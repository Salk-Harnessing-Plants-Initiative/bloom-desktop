/**
 * Scanner handler functions for GraviScan.
 *
 * Extracted from Ben's monolithic graviscan-handlers.ts.
 * Pure async exports with db injection — no ipcMain wrappers.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { PrismaClient } from '@prisma/client';
import { detectEpsonScannersAsync, buildSaneName } from '../lsusb-detection';
import { matchDetectedByPort } from './scanner-usb-refresh';
import type { ScanCoordinatorLike } from './session-handlers';
import {
  upsertScannerRow,
  disableStaleScannerRows,
  isUsablePort,
} from './scanner-upsert';
import { scanLog } from './scan-logger';
import type {
  DetectedScanner,
  GraviConfig,
  GraviConfigInput,
  GraviScanner,
  GraviScanPlatformInfo,
  ResetUsbResult,
  SaveScannersToDBResult,
  ScannerConfig,
} from '../../types/graviscan';
import { compareByUsbPort } from '../../utils/scanner-order';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MOCK_SCANNER_COUNT = 2;

/** Time to wait for USB bus to release after subprocess shutdown. */
const USB_RELEASE_WAIT_MS = 5000;

/**
 * Build a SANE device name from a scanner's USB bus/device numbers,
 * zero-padded to 3 digits each.
 *
 * Re-exported from `lsusb-detection`, which now owns the single definition.
 * Until this change the format existed in two places with identical bodies —
 * here and in `lsusb-detection.ts` — while this comment claimed it "lives in
 * exactly one place". It now does, and this re-export exists so the existing
 * importers (`session-handlers.ts`, `register-handlers.ts` via
 * `scannerHandlers.buildSaneName`, and the tests) keep working.
 *
 * **Do not reintroduce a local definition here.** `lsusb-detection.ts` uses
 * it internally and `scanner-handlers.ts` imports from `lsusb-detection.ts`,
 * so a definition in this direction creates a runtime circular import.
 *
 * ⚠️ A name built from stored `usb_bus`/`usb_device` is only valid if those
 * columns were re-resolved from the device's live position on the bus — see
 * `scanner-usb-refresh.ts`. A physical power-cycle always re-enumerates the
 * device at a new number (#182), and a stale-but-well-formed name passes
 * every validation and reaches libusb as a filter for a device that is no
 * longer there.
 */
export { buildSaneName };

// ---------------------------------------------------------------------------
// Helpers — mock-scanner construction & DB matching
// ---------------------------------------------------------------------------

/**
 * Build mock DetectedScanner objects from DB records (or generate fakes when
 * there are fewer DB records than MOCK_SCANNER_COUNT).
 */
function buildMockScanners(dbScanners: any[]): DetectedScanner[] {
  const scanners: DetectedScanner[] = [];
  for (let i = 0; i < MOCK_SCANNER_COUNT; i++) {
    if (i < dbScanners.length) {
      scanners.push({
        name: dbScanners[i].name,
        scanner_id: dbScanners[i].id,
        usb_bus: 1,
        usb_device: i + 1,
        usb_port: `1-${i + 1}`,
        is_available: true,
        vendor_id: dbScanners[i].vendor_id,
        product_id: dbScanners[i].product_id,
        sane_name: `epkowa:interpreter:001:${String(i + 1).padStart(3, '0')}`,
      });
    } else {
      scanners.push({
        name: `Mock Scanner ${i + 1}`,
        scanner_id: `mock-scanner-${i + 1}`,
        usb_bus: 1,
        usb_device: i + 1,
        usb_port: `1-${i + 1}`,
        is_available: true,
        vendor_id: '04b8',
        product_id: '013a',
        sane_name: `epkowa:interpreter:001:${String(i + 1).padStart(3, '0')}`,
      });
    }
  }
  return scanners;
}

/**
 * Match detected scanners to DB records by `usb_port`. Mutates
 * `detectedScanners` in-place (sets scanner_id and name).
 *
 * Governed by the same invariant as `upsertScannerRow`:
 *
 *   **A match on usb_bus+usb_device never assigns, changes or transfers a
 *   usb_port.** It is reachable only when BOTH the detected scanner's port
 *   and the candidate row's port are unusable.
 *
 * This is the only join between "whose plate barcodes" and "which physical
 * scanner" — its output becomes `GraviScan.tsx`'s `saneNames` map and from
 * there each worker's `--device`. A wrong binding here applies one scanner's
 * barcodes to another scanner's images, so a coincident `usb_device` (which
 * the kernel reassigns on every reconnect) must never be sufficient to claim
 * a row that holds a real port.
 *
 * Note the candidate set differs from `upsertScannerRow`'s: callers pass only
 * `enabled` rows, so a disabled row cannot compete for identity during a live
 * detection pass while remaining re-enableable on re-detect.
 *
 * Review round 5 (post-implementation review): an ambiguous match — more
 * than one candidate row on either tier — refuses to bind, exactly as
 * `upsertScannerRow`'s `>1` check refuses to write. A plain `Array.find()`
 * would silently apply one scanner's plate barcodes to another's images by
 * picking the first candidate in array order, which is the exact failure
 * mode this whole change exists to close — this function is the one place
 * that failure would reach the running session, not just the database.
 */
export interface MatchCandidateRow {
  id: string;
  name: string;
  usb_port: string | null;
  usb_bus: number | null;
  usb_device: number | null;
}

export function matchDetectedToDb(
  detectedScanners: DetectedScanner[],
  dbScanners: MatchCandidateRow[]
): void {
  for (const detected of detectedScanners) {
    let matches: MatchCandidateRow[];

    if (isUsablePort(detected.usb_port)) {
      matches = dbScanners.filter((s) => s.usb_port === detected.usb_port);
    } else {
      matches = dbScanners.filter(
        (s) =>
          !isUsablePort(s.usb_port) &&
          s.usb_bus === detected.usb_bus &&
          s.usb_device === detected.usb_device
      );
    }

    if (matches.length > 1) {
      scanLog(
        `[GraviScan:DETECT] ambiguous match for detected scanner ` +
          `port=${detected.usb_port || 'none'} bus=${detected.usb_bus ?? 'null'} device=${detected.usb_device ?? 'null'} ` +
          `candidates=${matches.map((m) => m.id).join(',')} — left unbound`
      );
      continue;
    }

    const match = matches[0];
    if (match) {
      detected.scanner_id = match.id;
      detected.name = match.name;
    }
  }
}

// ---------------------------------------------------------------------------
// Session validation state — module-level singleton
// ---------------------------------------------------------------------------

export interface SessionValidationState {
  isValidating: boolean;
  isValidated: boolean;
  validationError: string | null;
  detectedScanners: DetectedScanner[];
  cachedScannerIds: string[];
  allScannersAvailable: boolean;
}

const sessionValidation: SessionValidationState = {
  isValidating: false,
  isValidated: false,
  validationError: null,
  detectedScanners: [],
  cachedScannerIds: [],
  allScannersAvailable: false,
};

/**
 * Run background scanner validation on app startup.
 * Compares cached scanner IDs with currently connected scanners.
 */
export async function runStartupScannerValidation(
  db: PrismaClient,
  cachedScannerIds: string[]
): Promise<SessionValidationState> {
  sessionValidation.isValidating = true;
  sessionValidation.validationError = null;
  sessionValidation.cachedScannerIds = [...cachedScannerIds];

  // If no cached scanners, skip validation (first-time user)
  if (cachedScannerIds.length === 0) {
    sessionValidation.isValidating = false;
    sessionValidation.isValidated = false;
    sessionValidation.allScannersAvailable = false;
    return sessionValidation;
  }

  try {
    const mockEnabled = process.env.GRAVISCAN_MOCK?.toLowerCase() === 'true';

    // Get scanner records from database
    const dbScanners = await (db as any).graviScanner.findMany({
      where: { enabled: true },
    });

    let detectedScanners: DetectedScanner[] = [];

    if (mockEnabled) {
      detectedScanners = buildMockScanners(dbScanners);
    } else {
      const lsusbResult = await detectEpsonScannersAsync();

      if (!lsusbResult.success) {
        sessionValidation.isValidating = false;
        sessionValidation.isValidated = false;
        sessionValidation.validationError =
          lsusbResult.error || 'Scanner detection failed';
        return sessionValidation;
      }

      detectedScanners = lsusbResult.scanners;
      matchDetectedToDb(detectedScanners, dbScanners);
    }

    sessionValidation.detectedScanners = detectedScanners;

    // Build set of currently available scanner IDs
    const currentIds = new Set(
      detectedScanners.filter((s) => s.is_available).map((s) => s.scanner_id)
    );

    // Check if all cached scanners are still available
    const allScannersAvailable = cachedScannerIds.every((id) =>
      currentIds.has(id)
    );

    sessionValidation.allScannersAvailable = allScannersAvailable;
    sessionValidation.isValidated =
      allScannersAvailable && detectedScanners.length > 0;
    sessionValidation.isValidating = false;

    if (!allScannersAvailable) {
      sessionValidation.validationError =
        'Some previously configured scanners are no longer available';
    }

    return sessionValidation;
  } catch (error) {
    sessionValidation.isValidating = false;
    sessionValidation.isValidated = false;
    sessionValidation.validationError =
      error instanceof Error ? error.message : 'Validation failed';
    return sessionValidation;
  }
}

/**
 * Get current session validation state.
 */
export function getSessionValidationState(): SessionValidationState {
  return {
    ...sessionValidation,
    detectedScanners: [...sessionValidation.detectedScanners],
    cachedScannerIds: [...sessionValidation.cachedScannerIds],
  };
}

/**
 * Reset session validation (called on app close via IPC from renderer).
 */
export function resetSessionValidation(): void {
  sessionValidation.isValidating = false;
  sessionValidation.isValidated = false;
  sessionValidation.validationError = null;
  sessionValidation.detectedScanners = [];
  sessionValidation.cachedScannerIds = [];
  sessionValidation.allScannersAvailable = false;
}

// ---------------------------------------------------------------------------
// detectScanners
// ---------------------------------------------------------------------------

export async function detectScanners(db: PrismaClient) {
  try {
    const mockEnabled = process.env.GRAVISCAN_MOCK?.toLowerCase() === 'true';

    // Get scanner records from database
    const dbScanners = await (db as any).graviScanner.findMany({
      where: { enabled: true },
    });

    let detectedScanners: DetectedScanner[];

    if (mockEnabled) {
      detectedScanners = buildMockScanners(dbScanners);

      return {
        success: true,
        scanners: detectedScanners,
        count: detectedScanners.length,
        mock: true,
      };
    }

    // Real mode: detect via lsusb
    const lsusbResult = await detectEpsonScannersAsync();

    if (!lsusbResult.success) {
      return {
        success: false,
        error: lsusbResult.error,
        scanners: [] as DetectedScanner[],
        count: 0,
      };
    }

    detectedScanners = lsusbResult.scanners;

    // Match detected scanners against DB records by usb_bus + usb_device
    matchDetectedToDb(detectedScanners, dbScanners);

    // Tag any still-unmatched scanners as new
    for (const detected of detectedScanners) {
      if (!detected.scanner_id) {
        detected.scanner_id = `new:${detected.usb_bus}:${detected.usb_device}`;
      }
    }

    return {
      success: true,
      scanners: detectedScanners,
      count: detectedScanners.length,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Detection failed',
      scanners: [] as DetectedScanner[],
      count: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// getConfig
// ---------------------------------------------------------------------------

export async function getConfig(db: PrismaClient) {
  try {
    const config = await (db as any).graviConfig.findFirst();
    return {
      success: true,
      config: config as GraviConfig | null,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get config',
      config: null as GraviConfig | null,
    };
  }
}

// ---------------------------------------------------------------------------
// saveConfig
// ---------------------------------------------------------------------------

export async function saveConfig(
  db: PrismaClient,
  configInput: GraviConfigInput
) {
  try {
    const existing = await (db as any).graviConfig.findFirst();

    let config: GraviConfig;
    if (existing) {
      config = (await (db as any).graviConfig.update({
        where: { id: existing.id },
        data: {
          grid_mode: configInput.grid_mode,
          resolution: configInput.resolution,
        },
      })) as GraviConfig;
    } else {
      config = (await (db as any).graviConfig.create({
        data: {
          grid_mode: configInput.grid_mode,
          resolution: configInput.resolution,
          format: 'tiff',
        },
      })) as GraviConfig;
    }

    return {
      success: true,
      config,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to save config',
    };
  }
}

// ---------------------------------------------------------------------------
// saveScannersToDB
// ---------------------------------------------------------------------------

export async function saveScannersToDB(
  db: PrismaClient,
  scanners: Array<{
    name: string;
    display_name?: string | null;
    vendor_id: string;
    product_id: string;
    usb_port?: string;
    usb_bus?: number;
    usb_device?: number;
  }>
): Promise<SaveScannersToDBResult> {
  try {
    const savedScanners: GraviScanner[] = [];
    const refused: string[] = [];

    // Review round 5 (post-implementation review, BLOCKING #1): ports
    // already written by an earlier entry in THIS SAME payload. Necessary
    // because upsertScannerRow's own >1-candidate ambiguity check reads the
    // database per call — it cannot see a duplicate claim made by an
    // earlier iteration of this loop, since that earlier write already
    // committed exactly one row for the port by the time the next entry's
    // lookup runs. Without this, a payload reporting two different physical
    // devices under the same usb_port (a plausible detection-layer glitch)
    // would have its second entry silently update the row the first entry
    // just created, overwriting one scanner's identity with another's.
    const claimedPorts = new Set<string>();

    for (const scanner of scanners) {
      if (
        isUsablePort(scanner.usb_port) &&
        claimedPorts.has(scanner.usb_port)
      ) {
        scanLog(
          `[GraviScan:SAVE] duplicate usb_port within one payload port=${scanner.usb_port} ` +
            `— refused the second claimant, wrote nothing`
        );
        refused.push(scanner.usb_port);
        continue;
      }

      // Delegate the find-existing-and-upsert logic to the testable
      // helper (scanner-upsert.ts), shared with graviscan:disable-scanner.
      const saved = await upsertScannerRow(db, scanner);
      if (!saved) {
        // Refused: the scanner has no usable usb_port and so cannot be
        // identified, or a lookup was ambiguous. Either way nothing was
        // written and the reason is in the durable scan log. Never push a
        // null — register-handlers' spawn-on-discovery loop reads `.enabled`
        // and `.id` off every element of this array.
        refused.push(
          scanner.usb_port ||
            `${scanner.usb_bus ?? 'null'}:${scanner.usb_device ?? 'null'}`
        );
        continue;
      }
      if (isUsablePort(scanner.usb_port)) {
        claimedPorts.add(scanner.usb_port);
      }
      savedScanners.push(saved as GraviScanner);
    }

    // #230: disable (don't delete) any previously-enabled row whose
    // usb_port is NOT in the current payload. Preserves the FK chain to
    // historical GraviScan / GraviScanPlateAssignment rows (no
    // ON DELETE CASCADE on those references).
    //
    // Final-review fix #6: an EMPTY payload is treated as "nothing to
    // report" rather than "confirmed zero scanners are connected" —
    // skip the stale-disable step entirely in that case. Without this
    // guard, saveScannersToDB([]) would disable the entire fleet, since
    // an empty payload trivially yields an empty currentUsbPorts set
    // that no enabled row can match. A caller that genuinely wants to
    // report "everything just vanished" should still pass the (now
    // empty) list of currently-detected ports explicitly rather than
    // omitting scanners altogether.
    let disabled: string[] = [];
    const currentUsbPorts = scanners
      .map((s) => s.usb_port)
      .filter((p): p is string => typeof p === 'string' && p.length > 0);
    // A payload in which NO entry carries a usable usb_port is the signature
    // of an unavailable USB topology query, not of every scanner having been
    // unplugged — `detectEpsonScannersAsync` reports an empty port for all of them
    // when `lsusb -t` fails. Disabling on that signal would disable the whole
    // fleet on evidence that says nothing about whether the scanners are
    // present. (The genuinely-all-unplugged case yields an empty `scanners`
    // array instead, which the length guard below already skips.)
    if (scanners.length > 0 && currentUsbPorts.length > 0) {
      const staleResult = await disableStaleScannerRows(db, currentUsbPorts);
      disabled = staleResult.disabled;
      if (disabled.length > 0) {
        console.log(
          `[GraviScan:SAVE] Disabled ${disabled.length} stale scanner(s) not in current detection set:`,
          disabled
        );
      }
    }

    return {
      success: true,
      scanners: savedScanners,
      count: savedScanners.length,
      /** scanner_ids disabled as stale by this call (#230); consumed by
       * the coordinator-aware caller (register-handlers.ts) to stop any
       * orphaned worker subprocesses (#20). Always [] for an empty
       * payload — see final-review fix #6 above. */
      disabled,
      /** Detected scanners this call deliberately refused to persist: one
       * per scanner with no usable `usb_port` (unidentifiable) or whose
       * lookup was ambiguous. Each wrote nothing and logged its reason.
       * Surfaced separately so a caller can tell "nothing to do" apart from
       * "we declined to guess at scanner identity". */
      refused,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to save scanners',
      scanners: [] as GraviScanner[],
      disabled: [] as string[],
      refused: [] as string[],
    };
  }
}

// ---------------------------------------------------------------------------
// getPlatformInfo
// ---------------------------------------------------------------------------

export async function getPlatformInfo() {
  try {
    const mockEnabled = process.env.GRAVISCAN_MOCK?.toLowerCase() === 'true';

    const platform = process.platform;
    const isSupported = platform === 'linux' || platform === 'win32';
    const backend =
      platform === 'linux'
        ? 'sane'
        : platform === 'win32'
          ? 'twain'
          : 'unsupported';

    if (mockEnabled) {
      return {
        success: true,
        supported: true,
        backend: backend,
        mock_enabled: true,
        system_name: process.env.GRAVISCAN_SYSTEM_NAME || null,
      } as { success: boolean } & GraviScanPlatformInfo;
    }

    return {
      success: true,
      supported: isSupported,
      backend: backend,
      mock_enabled: mockEnabled,
      system_name: process.env.GRAVISCAN_SYSTEM_NAME || null,
    } as { success: boolean } & GraviScanPlatformInfo;
  } catch {
    return {
      success: false,
      supported: false,
      backend: 'unsupported',
      mock_enabled: false,
    } as { success: boolean } & GraviScanPlatformInfo;
  }
}

// ---------------------------------------------------------------------------
// validateConfig
// ---------------------------------------------------------------------------

export async function validateConfig(db: PrismaClient) {
  try {
    // 1. Load saved scanners from database
    const savedScanners = await (db as any).graviScanner.findMany({
      where: { enabled: true },
      orderBy: { createdAt: 'asc' },
    });

    // If no saved scanners, return no-config status
    if (savedScanners.length === 0) {
      return {
        success: true,
        status: 'no-config' as const,
        matched: [],
        missing: [],
        new: [],
        savedScanners: [],
        detectedScanners: [],
      };
    }

    // 2. Detect currently connected scanners via lsusb
    const mockEnabled = process.env.GRAVISCAN_MOCK?.toLowerCase() === 'true';
    let detectedScanners: DetectedScanner[] = [];

    if (mockEnabled) {
      detectedScanners = savedScanners.map((s: any, i: number) => ({
        name: s.name,
        scanner_id: s.id,
        usb_bus: s.usb_bus || 1,
        usb_device: s.usb_device || i + 1,
        usb_port: s.usb_port || `1-${i + 1}`,
        is_available: true,
        vendor_id: s.vendor_id,
        product_id: s.product_id,
        sane_name: `epkowa:interpreter:${String(s.usb_bus || 1).padStart(3, '0')}:${String(s.usb_device || i + 1).padStart(3, '0')}`,
      }));
    } else {
      const lsusbResult = await detectEpsonScannersAsync();

      if (!lsusbResult.success) {
        return {
          success: false,
          status: 'error' as const,
          error: lsusbResult.error || 'Scanner detection failed',
          matched: [] as Array<{
            saved: GraviScanner;
            detected: DetectedScanner;
          }>,
          missing: [] as GraviScanner[],
          new: [] as DetectedScanner[],
          savedScanners: savedScanners as GraviScanner[],
          detectedScanners: [] as DetectedScanner[],
        };
      }

      detectedScanners = lsusbResult.scanners;
    }

    // 3. Match by usb_port
    const detectedByPort = new Map<string, DetectedScanner>();
    for (const detected of detectedScanners) {
      if (detected.usb_port) {
        detectedByPort.set(detected.usb_port, detected);
      }
    }

    const matched: Array<{ saved: GraviScanner; detected: DetectedScanner }> =
      [];
    const missing: GraviScanner[] = [];

    for (const saved of savedScanners) {
      if (saved.usb_port && detectedByPort.has(saved.usb_port)) {
        const detected = detectedByPort.get(saved.usb_port)!;
        matched.push({ saved: saved as GraviScanner, detected });
        detectedByPort.delete(saved.usb_port);
      } else {
        missing.push(saved as GraviScanner);
      }
    }

    // Remaining detected scanners are "new" (not in saved config)
    const newScanners = Array.from(detectedByPort.values());

    // #230: auto-DISABLE (don't delete) stale scanners that are no
    // longer physically connected. Preserves the FK chain from
    // historical GraviScan / GraviScanPlateAssignment rows (the Prisma
    // schema has no ON DELETE CASCADE on those references).
    if (missing.length > 0) {
      for (const stale of missing) {
        console.log(
          `[GraviScan:VALIDATE] Auto-disabling stale scanner ${stale.display_name || stale.name} (port ${stale.usb_port}, id ${stale.id})`
        );
        await (db as any).graviScanner.update({
          where: { id: stale.id },
          data: { enabled: false },
        });
      }
      console.log(
        `[GraviScan:VALIDATE] Disabled ${missing.length} stale scanner(s)`
      );
    }

    // Determine status
    const isValid =
      missing.length === 0 && newScanners.length === 0 && matched.length > 0;
    const status = isValid
      ? 'valid'
      : missing.length > 0 || newScanners.length > 0
        ? 'mismatch'
        : 'no-config';

    return {
      success: true,
      status: status as 'valid' | 'mismatch' | 'no-config',
      matched,
      missing,
      new: newScanners,
      savedScanners: savedScanners as GraviScanner[],
      detectedScanners,
    };
  } catch (error) {
    return {
      success: false,
      status: 'error' as const,
      error: error instanceof Error ? error.message : 'Validation failed',
      matched: [] as Array<{ saved: GraviScanner; detected: DetectedScanner }>,
      missing: [] as GraviScanner[],
      new: [] as DetectedScanner[],
      savedScanners: [] as GraviScanner[],
      detectedScanners: [] as DetectedScanner[],
    };
  }
}

// ---------------------------------------------------------------------------
// resetUsb
// ---------------------------------------------------------------------------

/**
 * Full USB reset: shutdown SANE → clear stale addresses → re-detect → re-initialize.
 *
 * Replaces the partial pkill-based reset with a clean lifecycle:
 * 1. Graceful coordinator shutdown (sends quit to each subprocess, SANE closes)
 * 2. Clear usb_bus/usb_device in DB (keeps usb_port for stable matching)
 * 3. Wait for USB bus release
 * 4. Fresh lsusb detection
 * 5. Match to DB by usb_port, update usb_bus/usb_device
 * 6. Re-initialize coordinator with fresh ScannerConfigs
 */
export async function resetUsb(
  coordinator: ScanCoordinatorLike | null,
  db: PrismaClient
): Promise<ResetUsbResult> {
  try {
    // 1. Shutdown coordinator (graceful quit → SANE close → process exit)
    if (coordinator) {
      await coordinator.shutdown();
    }

    // 2. Clear stale USB addresses from DB (keep usb_port for matching)
    await (db as any).graviScanner.updateMany({
      where: { enabled: true },
      data: { usb_bus: null, usb_device: null },
    });

    // 3. Wait for USB bus release
    await new Promise((resolve) => setTimeout(resolve, USB_RELEASE_WAIT_MS));

    // 4. Fresh detection
    const mockEnabled = process.env.GRAVISCAN_MOCK?.toLowerCase() === 'true';
    const savedScanners = await (db as any).graviScanner.findMany({
      where: { enabled: true },
      orderBy: { createdAt: 'asc' },
    });

    let detectedScanners: DetectedScanner[];

    if (mockEnabled) {
      detectedScanners = savedScanners.map((s: any, i: number) => ({
        name: s.name,
        scanner_id: s.id,
        usb_bus: 1,
        usb_device: i + 1,
        usb_port: s.usb_port || `1-${i + 1}`,
        is_available: true,
        vendor_id: s.vendor_id,
        product_id: s.product_id,
        sane_name: `epkowa:interpreter:001:${String(i + 1).padStart(3, '0')}`,
      }));
    } else {
      const lsusbResult = await detectEpsonScannersAsync();
      if (!lsusbResult.success) {
        return {
          success: false,
          scanners: [],
          error: lsusbResult.error || 'lsusb detection failed',
        };
      }
      detectedScanners = lsusbResult.scanners;
    }

    // 5. Match detected → saved by usb_port, update usb_bus/usb_device.
    //
    // Uses the shared matcher from `scanner-usb-refresh` so the two paths
    // that resolve a scanner by port cannot drift — but keeps the SINGLE
    // detection pass above. Calling the refresh module's IO wrapper in this
    // loop would spawn a detection per scanner and give each row a
    // different view of the bus.
    //
    // NOTE: this deliberately CHANGES the duplicate-port tie-break. The old
    // `Map<usb_port, DetectedScanner>` kept the LAST entry for a duplicate
    // key; the shared matcher scans linearly and finds the FIRST. Real
    // detection dedupes by port so this cannot arise there, but the mock
    // branch above synthesises `usb_port: s.usb_port || \`1-${i + 1}\``,
    // which can collide — so the order is specified and tested rather than
    // left to a Map's iteration order (design.md Decision 2).
    const scannerConfigs: ScannerConfig[] = [];
    const scannerStatuses: Array<{
      id: string;
      status: 'ready' | 'disconnected';
    }> = [];

    for (const saved of savedScanners) {
      const detected = matchDetectedByPort(saved.usb_port, detectedScanners);

      if (!detected) {
        scannerStatuses.push({ id: saved.id, status: 'disconnected' });
        continue;
      }

      // Update DB with fresh USB address
      await (db as any).graviScanner.update({
        where: { id: saved.id },
        data: {
          usb_bus: detected.usb_bus,
          usb_device: detected.usb_device,
        },
      });

      scannerConfigs.push({
        scannerId: saved.id,
        saneName:
          detected.sane_name ||
          `epkowa:interpreter:${String(detected.usb_bus).padStart(3, '0')}:${String(detected.usb_device).padStart(3, '0')}`,
        plates: [],
      });
      scannerStatuses.push({ id: saved.id, status: 'ready' });
    }

    // 6. Re-initialize coordinator
    if (coordinator && scannerConfigs.length > 0) {
      await coordinator.initialize(scannerConfigs);
    }

    return { success: true, scanners: scannerStatuses };
  } catch (error) {
    return {
      success: false,
      scanners: [],
      error: error instanceof Error ? error.message : 'USB reset failed',
    };
  }
}

// ---------------------------------------------------------------------------
// getScannerStatus
// ---------------------------------------------------------------------------

/**
 * Merge live coordinator subprocess state with saved DB scanner rows.
 * Called by the renderer on page mount to show which scanners are
 * ready/starting/error/disconnected — includes saved scanners from the DB
 * that weren't detected as live subprocesses (`disconnected`).
 *
 * Deviation from production: production's `get-scanner-status` reads
 * `scanner.grid_mode` directly off the (production-only) per-scanner
 * `GraviScanner.grid_mode` column. `main`'s `GraviScanner` Prisma model has
 * no such column — `grid_mode` only exists on `GraviScan` (a per-scan
 * record) and `GraviConfig` (a global singleton config row). This is a
 * deliberate port deviation, not a bug: `gridMode` here is sourced from the
 * `GraviConfig` singleton (one query) and applied uniformly to every
 * scanner in the response, rather than per-scanner.
 */
export async function getScannerStatus(
  coordinator: ScanCoordinatorLike | null,
  db: PrismaClient
): Promise<{
  success: boolean;
  scanners: Array<{
    scannerId: string;
    displayName: string;
    usbPort: string | null;
    gridMode: string;
    status: 'ready' | 'starting' | 'error' | 'dead' | 'disconnected';
    error?: string;
  }>;
  error?: string;
}> {
  try {
    const subprocessStatuses = coordinator?.getScannerStatuses() ?? [];
    const statusMap = new Map(subprocessStatuses.map((s) => [s.scannerId, s]));

    const savedScanners = await (db as any).graviScanner.findMany({
      where: { enabled: true },
      orderBy: { createdAt: 'asc' },
    });

    // See deviation note in the docstring above: main has no per-scanner
    // grid_mode column, so source it from the GraviConfig singleton once
    // and apply the same value to every scanner in the response.
    const config = await (db as any).graviConfig.findFirst();
    const gridMode: string = config?.grid_mode ?? '2grid';

    // USB-port order: the order Detect labels them "Scanner 1", "Scanner 2",
    // so the page lists them that way and a file's Sc{K} is "Scanner K".
    // Array.sort is stable, so createdAt breaks ties.
    const ordered: typeof savedScanners = [...savedScanners].sort(
      compareByUsbPort
    );
    const scanners = ordered.map((saved: any) => {
      const subprocess = statusMap.get(saved.id);
      return {
        scannerId: saved.id as string,
        displayName: (saved.display_name || saved.name) as string,
        usbPort: (saved.usb_port ?? null) as string | null,
        gridMode,
        status: subprocess?.status ?? 'disconnected',
        error: subprocess?.error,
      };
    });

    return { success: true, scanners };
  } catch (error) {
    console.error('[GraviScan:STATUS] Error:', error);
    return {
      success: false,
      scanners: [],
      error: error instanceof Error ? error.message : 'Status query failed',
    };
  }
}
