/**
 * GraviScan IPC Handler Registration
 *
 * Wraps pure handler functions with ipcMain.handle() for 23 IPC channels.
 * This is the ONLY file where ipcMain.handle() calls exist for GraviScan.
 *
 * This is also where coordinator-aware orchestration around the DB-only
 * `scanner-handlers.ts` functions lives (e.g. spawn-on-discovery and
 * orphan-worker cleanup around `save-scanners-db`): `scanner-handlers.ts`
 * is documented as "Pure async exports with db injection — no ipcMain
 * wrappers", and `getCoordinator()` is only available here.
 */

import type { IpcMain, BrowserWindow } from 'electron';
import type { PrismaClient } from '@prisma/client';
import {
  resolveContainedPath,
  resolveContainedPathAllowingMissing,
} from './path-containment';
import * as scannerHandlers from './scanner-handlers';
import * as sessionHandlers from './session-handlers';
import * as imageHandlers from './image-handlers';
import * as scannerUpsert from './scanner-upsert';
import * as verifyPlatesHandlers from './verify-plates';
import * as excelParser from './excel-parser';
import { buildStartScanPlan, buildTestScanPlan } from './start-scan-paths';
import type { SessionFns, ScanCoordinatorLike } from './session-handlers';
import type { VerifyPlateInput } from './verify-plates';
import type { SessionRecords } from './session-records';
import { verifyProgressToWindow, windowSender } from './recording-wiring';
import { isValidWaveNumber } from '../database-handlers';
import { BLOOM_OFF_MESSAGE, bloomConnectedHere } from '../config-store';
import { DOWNLOAD_DURING_SCAN } from '../../types/graviscan';

let registered = false;
/** A Start Scan or Test Scanners request is being set up (#505). */
let starting = false;

/** A Cancel is still stopping the scanners (#506 review, item 8). */
let cancelling = false;

/** Refusal for a second start while the first is still being set up. */
export const ALREADY_STARTING = 'A scan is already starting.';

/** Refusal while a Cancel is still stopping the scanners. */
export const CANCEL_STILL_RUNNING =
  'The last scan is still being cancelled. Try again in a few seconds.';

/**
 * Refusal while the last session's QR check runs: a swap it corrects would
 * not reach a session that had already started (#506 review, item 9).
 */
export const QR_CHECK_STILL_RUNNING =
  "The last scan's QR check is still running. Try again when it has finished.";

// Kept exported from here for existing callers; defined with the types so
// the page can recognise it.
export { DOWNLOAD_DURING_SCAN };

/**
 * Whether a GraviScan scan is busy: a start is being set up, or a session
 * is active. False until the handlers are registered (CylinderScan mode).
 * Read by the database handlers, which refuse metadata link changes then.
 */
let busyProbe: (() => boolean) | null = null;
export function isGraviScanBusy(): boolean {
  return busyProbe?.() ?? false;
}

/** Sent whenever `isGraviScanBusy()` may have changed; pages ask again. */
const SCAN_ACTIVITY_CHANGED = 'graviscan:scan-activity-changed';

/**
 * Error returned to the renderer for any path that fails containment.
 * Deliberately uniform — it must not leak whether the rejected path
 * exists, nor where it actually resolved to.
 */
const OUTSIDE_SCAN_DIR = 'Path outside scan directory';

export function registerGraviScanHandlers(
  ipcMain: IpcMain,
  db: PrismaClient,
  getMainWindow: () => BrowserWindow | null,
  baseSessionFns: SessionFns,
  getCoordinator: () => ScanCoordinatorLike | null,
  createCoordinator?: () => Promise<ScanCoordinatorLike>,
  sessionRecords?: SessionRecords
): void {
  if (registered) {
    throw new Error('GraviScan IPC handlers are already registered');
  }
  registered = true;
  // Checks the window at send time (it may close mid-scan or mid-verify).
  const send = windowSender(getMainWindow);

  // Every session set or cleared goes through here — startScan sets it,
  // endScanSession clears it on every outcome — so each change is
  // announced, whatever the mode, and whether or not a QR check runs (#584).
  const announceActivity = () => send(SCAN_ACTIVITY_CHANGED);
  const sessionFns: SessionFns = {
    getScanSession: baseSessionFns.getScanSession,
    setScanSession: (session) => {
      baseSessionFns.setScanSession(session);
      announceActivity();
    },
  };
  const busy = () => starting || !!baseSessionFns.getScanSession()?.isActive;
  busyProbe = busy;

  // Helper to wrap handlers with error handling
  function wrapHandler<T>(
    handler: () => Promise<T>
  ): () => Promise<
    { success: true; data: T } | { success: false; error: string }
  > {
    return async () => {
      try {
        const data = await handler();
        return { success: true, data };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error('[GraviScan IPC]', message);
        return { success: false, error: message };
      }
    };
  }

  // --- Scanner handlers ---
  ipcMain.handle('graviscan:detect-scanners', () =>
    wrapHandler(() => scannerHandlers.detectScanners(db))()
  );

  ipcMain.handle('graviscan:get-config', () =>
    wrapHandler(() => scannerHandlers.getConfig(db))()
  );

  ipcMain.handle('graviscan:save-config', (_event, config) =>
    wrapHandler(() => scannerHandlers.saveConfig(db, config))()
  );

  ipcMain.handle('graviscan:save-scanners-db', (_event, scanners) =>
    wrapHandler(async () => {
      const result = await scannerHandlers.saveScannersToDB(db, scanners);

      // Bug found via E2E reproduction (Configure Scanner UI review): this
      // used to call getCoordinator() (a read-only lookup), which returns
      // null until something else has already created the coordinator —
      // in practice, only graviscan:start-scan ever did that. In a fresh
      // app session where the operator's first action is Detect Scanners
      // (never having started a scan), the coordinator was never created,
      // so spawn-on-discovery silently did nothing and every scanner sat
      // at "disconnected" forever, no matter how many times Detect/Reset
      // USB were clicked. createCoordinator() lazily creates it if needed,
      // matching what #234's "spawn a worker on discovery" doc comment
      // below actually promises. Falls back to getCoordinator() when no
      // createCoordinator is supplied (defensive: keeps this handler
      // usable if a future caller doesn't wire up lazy creation).
      // Guard the lazy-create call itself: it runs AFTER saveScannersToDB()
      // has already committed, so a throw here (e.g. a dynamic-import
      // failure inside getOrCreateCoordinator) must not propagate past
      // this point — wrapHandler's outer catch would turn the whole
      // response into {success:false}, discarding the already-successful
      // save and reporting a false "Save failed" to the operator for
      // data that did persist. Skipping spawn-on-discovery for this call
      // (the scanner rows are still saved; they come online on the next
      // successful Detect/Reset) is the safe failure mode here.
      let coordinator: ScanCoordinatorLike | null = null;
      try {
        coordinator = createCoordinator
          ? await createCoordinator()
          : getCoordinator();
      } catch (err) {
        console.error(
          '[GraviScan:SAVE] Failed to create coordinator, skipping spawn-on-discovery:',
          err instanceof Error ? err.message : err
        );
      }
      if (coordinator && result.success) {
        // #20 (Copilot PR #237 review): stop worker subprocesses for any
        // scanner rows that were just disabled as stale, so they don't
        // keep holding USB / SANE resources after disable.
        if (result.disabled && result.disabled.length > 0) {
          await scannerUpsert.stopWorkersForDisabledScanners(
            coordinator,
            result.disabled
          );
        }

        // #234: spawn a worker for any saved, enabled scanner that
        // doesn't already have one running. Lets a newly-detected (or
        // re-enabled) scanner come online without an app restart.
        //
        // Final-review fix #5: do NOT await this chain before returning
        // the IPC response. When a scan is active, coordinator.addScanner()
        // doesn't resolve until the NEXT 'cycle-complete' event — awaiting
        // it here would hold this IPC response open for a full scan
        // interval per new scanner (potentially hours for a continuous
        // session).
        //
        // Second-round fix: the spawns themselves are serialized among
        // each other (not fired concurrently) via this promise chain.
        // NOTE (fix-graviscan-scanner-init-race): the original rationale
        // cited here — scan-coordinator.ts's now-renamed "Staggered
        // initialization" doc comment, arguing sequential spawns prevent
        // SANE contention — no longer holds; each subprocess has its own
        // independent SANE context, and ScanCoordinator.initialize()
        // itself now spawns concurrently for exactly that reason (closes
        // #144). This chain is kept serialized anyway as an independent,
        // lower-priority choice (avoids bursting several Python subprocess
        // spawns at once from a single live "detect scanners" IPC call);
        // revisit if that also proves unnecessary. `void` only the tail
        // of the chain — the handler's own return never waits on it.
        let spawnChain: Promise<void> = Promise.resolve();
        for (const saved of result.scanners) {
          if (!saved.enabled || coordinator.hasWorker(saved.id)) continue;

          // Final-review fix #8: usb_bus/usb_device can be null right
          // after a reset-usb (which clears them pending re-detection).
          // Synthesizing a fake "000:000" saneName would pass
          // buildSubprocessEnv's /^\d{3}$/ validation and reach the
          // libusb shim as a bogus filter value instead of failing
          // loudly — skip spawning instead and log why.
          if (saved.usb_bus == null || saved.usb_device == null) {
            console.log(
              `[GraviScan:SAVE] Skipping spawn for ${saved.id}: missing usb_bus/usb_device (likely mid reset-usb)`
            );
            continue;
          }

          const saneName = scannerHandlers.buildSaneName(
            saved.usb_bus,
            saved.usb_device
          );
          spawnChain = spawnChain.then(() => {
            console.log(
              `[GraviScan:SAVE] Spawning worker for newly-discovered scanner ${saved.id} (port ${saved.usb_port})`
            );
            return coordinator
              .addScanner({
                scannerId: saved.id,
                saneName,
                plates: [],
              })
              .catch((err: unknown) => {
                console.error(
                  `[GraviScan:SAVE] Failed to spawn worker for ${saved.id}:`,
                  err
                );
              });
          });
        }
        void spawnChain;
      }

      return result;
    })()
  );

  /**
   * Disable a single scanner row (per-row "Remove" action).
   * Sets enabled=false on the matching GraviScanner row and asks the
   * coordinator to stop the worker (if any). Returns { ok: true } /
   * { ok: false, error } rather than the generic wrapHandler shape, to
   * match the renderer contract for surfacing a success/failure toast.
   */
  ipcMain.handle(
    'graviscan:disable-scanner',
    async (_event, scannerId: string) => {
      try {
        const coordinator = getCoordinator();
        const result = await scannerUpsert.disableScannerById(
          db,
          coordinator,
          scannerId
        );
        if (result.ok) {
          console.log(`[GraviScan:DISABLE] Scanner ${scannerId} disabled`);
        } else {
          // Manual cast: this repo's tsconfig doesn't set strictNullChecks,
          // so control-flow narrowing on the `ok` discriminant doesn't
          // apply here (matches the reference implementation's workaround).
          const err = (result as { ok: false; error: string }).error;
          console.warn('[GraviScan:DISABLE]', err);
        }
        return result;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Failed to disable scanner';
        console.error('[GraviScan:DISABLE] Error:', error);
        return { ok: false as const, error: message };
      }
    }
  );

  ipcMain.handle('graviscan:platform-info', () =>
    wrapHandler(() => scannerHandlers.getPlatformInfo())()
  );

  ipcMain.handle('graviscan:validate-scanners', (_event, cachedIds) =>
    wrapHandler(() =>
      scannerHandlers.runStartupScannerValidation(db, cachedIds)
    )()
  );

  ipcMain.handle('graviscan:validate-config', () =>
    wrapHandler(() => scannerHandlers.validateConfig(db))()
  );

  ipcMain.handle('graviscan:reset-usb', () =>
    wrapHandler(async () => {
      // Same fix as graviscan:save-scanners-db above: getCoordinator()
      // alone returns null until a coordinator has already been created
      // elsewhere, so a Reset USB click before any scan has ever started
      // silently shut down nothing and re-initialized nothing — every
      // scanner ended up "disconnected" with no coordinator entry at all,
      // never "ready". createCoordinator() lazily creates one so reset
      // actually has a coordinator to shut down and re-initialize.
      const coordinator = createCoordinator
        ? await createCoordinator()
        : getCoordinator();
      return scannerHandlers.resetUsb(coordinator, db);
    })()
  );

  /**
   * Merge live coordinator subprocess status with saved DB scanner rows.
   * Called by the renderer on page mount to show which scanners are
   * ready/starting/error/disconnected. Returns the getScannerStatus()
   * result shape directly (not wrapped via wrapHandler) — matching
   * production's `{ success, scanners, error? }` contract, same as
   * `graviscan:disable-scanner` above.
   */
  ipcMain.handle('graviscan:get-scanner-status', () =>
    scannerHandlers.getScannerStatus(getCoordinator(), db)
  );

  // --- Session handlers ---
  ipcMain.handle('graviscan:start-scan', async (_event, params) => {
    // Reject if scan already in progress
    const current = sessionFns.getScanSession();
    if (current?.isActive) {
      return { success: false, error: 'Scan already in progress' };
    }
    // One start at a time: a second request while this one is still
    // building its plan, opening the session row or starting the scanners
    // is refused, so two starts can't both get through (#505).
    if (starting) return { success: false, error: ALREADY_STARTING };
    if (cancelling) return { success: false, error: CANCEL_STILL_RUNNING };
    if (sessionRecords?.getLastSession()?.verifying) {
      return { success: false, error: QR_CHECK_STILL_RUNNING };
    }
    starting = true;
    announceActivity();
    try {
      return await startScanRequest(params);
    } finally {
      starting = false;
      announceActivity();
    }
  });

  async function startScanRequest(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    params: any
  ) {
    // Every output path is built here, in the main process, from the
    // database and the operator's choices (start-scan-paths.ts): the rig's
    // session folder and file names, each checked to be inside the scan
    // output directory. The renderer sends no paths.
    const outputDirResult = imageHandlers.getOutputDir();
    if (!outputDirResult.success || !outputDirResult.path) {
      return {
        success: false,
        error: 'Cannot determine scan directory for path validation',
      };
    }
    let plan: Awaited<ReturnType<typeof buildStartScanPlan>>;
    try {
      const now = () => new Date();
      plan =
        params?.test === true
          ? await buildTestScanPlan(
              { outputDir: outputDirResult.path, now },
              params
            )
          : await buildStartScanPlan(
              {
                db,
                outputDir: outputDirResult.path,
                systemName: process.env.GRAVISCAN_SYSTEM_NAME || '',
                now,
              },
              params
            );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      console.error('[GraviScan IPC] Failed to prepare scan:', msg);
      return { success: false, error: `Failed to prepare scan: ${msg}` };
    }
    if ('error' in plan) return { success: false, error: plan.error };
    const outputPaths = plan.outputPaths;
    params = {
      test: params?.test === true,
      scanners: plan.scanners,
      interval: params?.interval,
      metadata: params?.metadata,
    };

    // Lazy coordinator creation — first start-scan creates + wires the coordinator
    let coordinator = getCoordinator();
    if (!coordinator && createCoordinator) {
      try {
        coordinator = await createCoordinator();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('[GraviScan IPC] Failed to create coordinator:', msg);
        return {
          success: false,
          error: `Failed to initialize scanner coordinator: ${msg}`,
        };
      }
    }
    const result = await wrapHandler(() =>
      sessionHandlers.startScan(
        coordinator,
        params,
        sessionFns,
        (error) =>
          send('graviscan:scan-error', {
            scannerId: null,
            plateIndex: null,
            error,
          }),
        sessionRecords?.hooks
      )
    )();
    // The renderer tracks each job by the path built above.
    if (result.success && result.data.success) {
      return { ...result, data: { ...result.data, outputPaths } };
    }
    return result;
  }

  // Whether a scan is starting or running, for pages that lock during one.
  ipcMain.handle('graviscan:get-scan-activity', () =>
    wrapHandler(() => Promise.resolve({ busy: busy() }))()
  );

  ipcMain.handle('graviscan:get-scan-status', () =>
    wrapHandler(() =>
      Promise.resolve(
        sessionHandlers.getScanStatus(
          sessionFns,
          sessionRecords?.getLastSession() ?? null
        )
      )
    )()
  );

  ipcMain.handle('graviscan:cancel-scan', async () => {
    // Start is refused until the scanners have stopped: a session started
    // sooner would open on workers that are about to be cleared.
    cancelling = true;
    try {
      return await wrapHandler(() =>
        sessionHandlers.cancelScan(
          getCoordinator(),
          sessionFns,
          sessionRecords?.hooks
        )
      )();
    } finally {
      cancelling = false;
    }
  });

  // Returns `retryScanner()`'s own `{ success, error? }` shape directly
  // (matching `disable-scanner`'s convention above) rather than via
  // `wrapHandler`, which would double-nest it inside a `{ success, data }`
  // envelope — `retryScanner()` already does its own try/catch.
  ipcMain.handle('graviscan:retry-scanner', (_event, scannerId: string) =>
    sessionHandlers.retryScanner(getCoordinator(), db, sessionFns, scannerId)
  );

  // --- Image handlers ---
  ipcMain.handle('graviscan:get-output-dir', () =>
    wrapHandler(() => Promise.resolve(imageHandlers.getOutputDir()))()
  );

  ipcMain.handle(
    'graviscan:read-scan-image',
    async (_event, filePath, opts) => {
      // Path validation: ensure file is within scan output directory
      const outputDirResult = imageHandlers.getOutputDir();
      if (!outputDirResult.success || !outputDirResult.path) {
        return {
          success: false,
          error: 'Cannot determine scan directory for path validation',
        };
      }
      // Resolve symlinks on both sides before comparing (prevents symlink
      // escapes). Shared with verify-plates.ts via path-containment.ts.
      // Both failure reasons return the SAME message on purpose: telling the
      // renderer apart "outside the directory" from "does not exist" would
      // leak whether an arbitrary path exists on disk.
      const contained = resolveContainedPath(outputDirResult.path, filePath);
      if (!contained.ok) {
        return { success: false, error: OUTSIDE_SCAN_DIR };
      }
      // readScanImage() already returns its own {success, dataUri?,
      // error?} envelope (and never throws — every failure path inside it
      // is caught internally), matching the shape the two early returns
      // above already use. Do NOT wrap it in wrapHandler()'s {success,
      // data} envelope — that would double-nest the result and leave
      // `dataUri` undefined for every real caller.
      return imageHandlers.readScanImage(contained.path, opts);
    }
  );

  ipcMain.handle('graviscan:upload-all-scans', () => {
    // Uploads to Bloom, then backs up to Box: neither while Bloom is off
    if (!bloomConnectedHere()) {
      return { success: false, error: BLOOM_OFF_MESSAGE };
    }
    // Upload guard: reject when scanning
    const coordinator = getCoordinator();
    if (coordinator?.isScanning) {
      return {
        success: false,
        error: 'Cannot upload while scanning is in progress',
      };
    }
    // Check window at send-time, not registration-time (window may close mid-upload)
    const onProgress = (progress: unknown) => {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send('graviscan:upload-progress', progress);
      }
    };
    return wrapHandler(() => imageHandlers.uploadAllScans(db, onProgress))();
  });

  /**
   * Create a directory recursively (idempotent). Used by the renderer to
   * create the per-session scan folder upfront, before any cycle begins.
   * Returns imageHandlers.ensureDir()'s result shape directly, matching
   * production's `{ success, path?, error? }` contract.
   *
   * The caller-supplied path is confined to the scan output directory, the
   * same guarantee `read-scan-image` above enforces — this handler calls
   * `fs.promises.mkdir(..., { recursive: true })`, so without the check any
   * renderer reaching this channel could create directory trees anywhere the
   * app user can write.
   */
  ipcMain.handle('graviscan:ensure-dir', (_event, dirPath: string) => {
    // Missing/non-string input goes straight through so image-handlers keeps
    // ownership of the 'dirPath is required' error (path.resolve would throw
    // on it here).
    if (!dirPath || typeof dirPath !== 'string') {
      return imageHandlers.ensureDir(dirPath);
    }

    const outputDirResult = imageHandlers.getOutputDir();
    if (!outputDirResult.success || !outputDirResult.path) {
      return Promise.resolve({
        success: false,
        error: 'Cannot determine scan directory for path validation',
      });
    }

    const contained = resolveContainedPathAllowingMissing(
      outputDirResult.path,
      dirPath
    );
    if (!contained.ok) {
      return Promise.resolve({ success: false, error: OUTSIDE_SCAN_DIR });
    }

    return imageHandlers.ensureDir(contained.path);
  });

  /**
   * List image files in the scan output directory (or a given session
   * directory), sorted newest-first. Returns
   * imageHandlers.listScanFiles()'s result shape directly, matching
   * production's `{ success, files, error? }` contract.
   *
   * A caller-supplied `dirPath` is confined to the scan output directory
   * (`readdirSync`/`statSync` on an arbitrary path would otherwise let a
   * renderer enumerate the filesystem). No `dirPath` means base-dir mode,
   * where `listScanFiles()` resolves the output directory itself — nothing
   * untrusted to validate.
   */
  ipcMain.handle('graviscan:list-scan-files', (_event, dirPath?: string) => {
    if (dirPath === undefined || dirPath === null) {
      return Promise.resolve(imageHandlers.listScanFiles(undefined));
    }

    const outputDirResult = imageHandlers.getOutputDir();
    if (!outputDirResult.success || !outputDirResult.path) {
      return Promise.resolve({
        success: false,
        files: [],
        error: 'Cannot determine scan directory for path validation',
      });
    }

    // Allow a not-yet-created directory: listScanFiles() answers that with
    // `{ success: true, files: [] }`, and turning it into a containment
    // error would change the documented contract.
    const contained = resolveContainedPathAllowingMissing(
      outputDirResult.path,
      dirPath
    );
    if (!contained.ok) {
      return Promise.resolve({
        success: false,
        files: [],
        error: OUTSIDE_SCAN_DIR,
      });
    }

    return Promise.resolve(imageHandlers.listScanFiles(contained.path));
  });

  ipcMain.handle('graviscan:download-images', (_event, params) => {
    if (busy()) {
      return { success: false, error: DOWNLOAD_DURING_SCAN };
    }
    // Check window at send-time, not registration-time
    const onProgress = (progress: unknown) => {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send('graviscan:download-progress', progress);
      }
    };
    return wrapHandler(() =>
      imageHandlers.downloadImages(db, params, onProgress)
    )();
  });

  // --- Post-scan QR verification ---
  ipcMain.handle(
    'graviscan:verify-plates',
    (
      _event,
      plates: VerifyPlateInput[],
      experimentId?: unknown,
      waveNumber?: unknown
    ) => {
      // Every DB write verifyPlates() performs is keyed on
      // (experiment_id, scanner_id, plate_index). Without an experimentId
      // those writes could hit a *different* experiment's row for the same
      // long-lived scanner and position, so reject rather than proceed
      // unscoped. `experimentId` is untyped in this signature because the IPC
      // payload genuinely is: a renderer can send anything.
      //
      // The check is on the TYPE, not truthiness. Prisma drops a `where` key
      // whose value is `undefined` and accepts a filter object
      // (`{ not: 'zzz' }`) in place of a scalar, so a non-string experimentId
      // that happens to be truthy would widen every downstream write to the
      // whole table. verifyPlates() re-checks this itself — this is a second
      // gate at the boundary, not a substitute for that one.
      if (typeof experimentId !== 'string' || !experimentId) {
        const error =
          'graviscan:verify-plates requires an experimentId (a non-empty ' +
          'string) — refusing to run verification without an experiment scope';
        console.error('[GraviScan IPC]', error);
        return Promise.resolve({
          success: false,
          error,
          results: [],
          swaps: [],
        });
      }

      // waveNumber is optional, but if the caller supplied *something*, it
      // must be a valid non-negative integer — same validation as every
      // other waveNumber boundary in this codebase (isValidWaveNumber()),
      // checked here at the IPC boundary too, not only inside
      // verifyPlates() itself.
      if (waveNumber !== undefined && !isValidWaveNumber(waveNumber)) {
        const error =
          'graviscan:verify-plates requires waveNumber (when supplied) to ' +
          'be a non-negative integer';
        console.error('[GraviScan IPC]', error);
        return Promise.resolve({
          success: false,
          error,
          results: [],
          swaps: [],
        });
      }

      // verify-plates.ts validates every imagePath against this directory
      // before decoding. It takes the directory as a parameter rather than
      // reading it from `electron.app` itself, which keeps that module free
      // of any Electron dependency (same reason its progress events are
      // callback-injected rather than sent via webContents directly).
      const outputDirResult = imageHandlers.getOutputDir();
      if (!outputDirResult.success || !outputDirResult.path) {
        const error = 'Cannot determine scan directory for path validation';
        console.error('[GraviScan IPC]', error);
        return Promise.resolve({
          success: false,
          error,
          results: [],
          swaps: [],
        });
      }

      const onProgress = verifyProgressToWindow(send);
      // NOTE: this handler intentionally returns verifyPlates()'s own
      // { success, results, swaps } envelope rather than wrapping it in
      // wrapHandler's { success, data }. The renderer contract for the
      // verify-* channels is the flat shape — don't "fix" this to match the
      // other handlers.
      return verifyPlatesHandlers.verifyPlates(
        db,
        plates,
        experimentId,
        outputDirResult.path,
        onProgress,
        waveNumber as number | undefined
      );
    }
  );

  // --- Metadata spreadsheet parsing ---
  // Runs in the main process, not the renderer — see excel-parser.ts's
  // doc comment for why (exceljs's browser bundle isn't actually
  // renderer-safe).
  ipcMain.handle('graviscan:parse-excel-file', (_event, buffer: ArrayBuffer) =>
    wrapHandler(() => excelParser.parseExcelWorkbook(Buffer.from(buffer)))()
  );
}

/**
 * Reset registration state (for testing only).
 */
export function _resetRegistration(): void {
  registered = false;
  starting = false;
  cancelling = false;
  busyProbe = null;
}
