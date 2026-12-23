// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * The main process reports whether a GraviScan scan is busy (starting, or a
 * session is active) and announces every change, whatever the mode or
 * outcome — so pages don't depend on which scan events a session happens to
 * send (#584).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/main/graviscan/session-handlers', () => ({
  startScan: vi.fn(),
  getScanStatus: vi.fn().mockReturnValue(null),
  cancelScan: vi.fn().mockResolvedValue({ success: true }),
  retryScanner: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('../../../src/main/graviscan/image-handlers', () => ({
  getOutputDir: vi
    .fn()
    .mockReturnValue({ success: true, path: '/home/user/.bloom/graviscan' }),
  downloadImages: vi
    .fn()
    .mockResolvedValue({ success: true, total: 0, copied: 0, errors: [] }),
}));

vi.mock('../../../src/main/graviscan/start-scan-paths', () => ({
  buildStartScanPlan: vi.fn(),
  buildTestScanPlan: vi.fn(),
}));

import * as sessionHandlers from '../../../src/main/graviscan/session-handlers';
import * as imageHandlers from '../../../src/main/graviscan/image-handlers';
import * as startScanPaths from '../../../src/main/graviscan/start-scan-paths';
import {
  registerGraviScanHandlers,
  _resetRegistration,
  isGraviScanBusy,
} from '../../../src/main/graviscan/register-handlers';
import { DOWNLOAD_DURING_SCAN } from '../../../src/types/graviscan';

const ACTIVITY = 'graviscan:scan-activity-changed';

function createMockIpcMain() {
  const handlers = new Map<string, (...args: any[]) => any>();
  return {
    handle: vi.fn((channel: string, handler: (...args: any[]) => any) => {
      handlers.set(channel, handler);
    }),
    invoke: (channel: string, ...args: unknown[]) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`No handler for ${channel}`);
      return handler({}, ...args);
    },
  };
}

const PLAN = {
  scanners: [],
  outputPaths: {},
};

describe('GraviScan scan activity (#584)', () => {
  let ipc: ReturnType<typeof createMockIpcMain>;
  let session: any;
  const send = vi.fn();
  /** The session functions the handlers pass on (what startScan uses). */
  let passedFns: { setScanSession: (s: any) => void } | null;
  /** Resolves the in-flight startScan call. */
  let finishStart: (result: unknown) => void;

  const activity = () => ipc.invoke('graviscan:get-scan-activity');
  const announcements = () =>
    send.mock.calls.filter(([channel]) => channel === ACTIVITY).length;

  beforeEach(() => {
    vi.clearAllMocks();
    _resetRegistration();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    session = null;
    passedFns = null;
    vi.mocked(startScanPaths.buildStartScanPlan).mockResolvedValue(PLAN as any);
    vi.mocked(startScanPaths.buildTestScanPlan).mockResolvedValue(PLAN as any);
    // Like the real startScan: holds until the scanners are up, then sets
    // the session through the functions it was given.
    vi.mocked(sessionHandlers.startScan).mockImplementation(
      (_coordinator: any, _params: any, fns: any) => {
        passedFns = fns;
        return new Promise((resolve) => {
          finishStart = resolve;
        }) as any;
      }
    );
    ipc = createMockIpcMain();
    registerGraviScanHandlers(
      ipc as any,
      {} as any,
      () => ({ isDestroyed: () => false, webContents: { send } }) as any,
      {
        getScanSession: () => session,
        setScanSession: (s: any) => {
          session = s;
        },
      },
      vi.fn(() => ({ isScanning: false })) as any
    );
  });

  it('is not busy with no scan', async () => {
    expect(await activity()).toEqual({ success: true, data: { busy: false } });
    expect(isGraviScanBusy()).toBe(false);
  });

  it('is busy, and announces it, as soon as a start is accepted', async () => {
    const start = ipc.invoke('graviscan:start-scan', {});
    await vi.waitFor(() => expect(passedFns).not.toBeNull());

    expect(session).toBeNull();
    expect(await activity()).toEqual({ success: true, data: { busy: true } });
    expect(isGraviScanBusy()).toBe(true);
    expect(announcements()).toBeGreaterThanOrEqual(1);

    finishStart({ success: false, error: 'no scanners' });
    await start;
  });

  it('is not busy, and announces it, when a start fails', async () => {
    const start = ipc.invoke('graviscan:start-scan', {});
    await vi.waitFor(() => expect(passedFns).not.toBeNull());
    const before = announcements();

    finishStart({ success: false, error: 'no scanners' });
    await start;

    expect(await activity()).toEqual({ success: true, data: { busy: false } });
    expect(announcements()).toBeGreaterThan(before);
  });

  it('stays busy after the start while the session runs', async () => {
    const start = ipc.invoke('graviscan:start-scan', {});
    await vi.waitFor(() => expect(passedFns).not.toBeNull());
    passedFns!.setScanSession({ isActive: true });
    finishStart({ success: true });
    await start;

    expect(await activity()).toEqual({ success: true, data: { busy: true } });
  });

  it.each([
    ['a single scan', {}],
    ['a Test Scan (no QR check)', { test: true }],
  ])(
    'announces the end of %s when its session is cleared',
    async (_label, params) => {
      const start = ipc.invoke('graviscan:start-scan', params);
      await vi.waitFor(() => expect(passedFns).not.toBeNull());
      passedFns!.setScanSession({ isActive: true });
      finishStart({ success: true });
      await start;
      const before = announcements();

      // endScanSession clears the session through the same functions, on
      // every outcome.
      passedFns!.setScanSession(null);

      expect(announcements()).toBe(before + 1);
      expect(await activity()).toEqual({
        success: true,
        data: { busy: false },
      });
    }
  );

  it('refuses a download while a start is still setting up the scanners', async () => {
    const start = ipc.invoke('graviscan:start-scan', {});
    await vi.waitFor(() => expect(passedFns).not.toBeNull());

    expect(
      await ipc.invoke('graviscan:download-images', { experimentId: 'e' })
    ).toEqual({ success: false, error: DOWNLOAD_DURING_SCAN });
    expect(imageHandlers.downloadImages).not.toHaveBeenCalled();

    finishStart({ success: false, error: 'no scanners' });
    await start;
    const after = await ipc.invoke('graviscan:download-images', {
      experimentId: 'e',
    });
    expect(after.success).toBe(true);
  });
});
