// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Start Scan is refused while a cancel is still stopping the scanners, and
 * while the last session's QR check is still running (#506 review, items 8
 * and 9).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/main/graviscan/session-handlers', () => ({
  startScan: vi.fn().mockResolvedValue({ success: true }),
  getScanStatus: vi.fn().mockReturnValue(null),
  cancelScan: vi.fn().mockResolvedValue({ success: true }),
  retryScanner: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('../../../src/main/graviscan/image-handlers', () => ({
  getOutputDir: vi
    .fn()
    .mockReturnValue({ success: true, path: '/home/user/.bloom/graviscan' }),
}));

vi.mock('../../../src/main/graviscan/start-scan-paths', () => ({
  buildStartScanPlan: vi.fn(),
  buildTestScanPlan: vi.fn(),
}));

import * as sessionHandlers from '../../../src/main/graviscan/session-handlers';
import * as startScanPaths from '../../../src/main/graviscan/start-scan-paths';
import {
  registerGraviScanHandlers,
  _resetRegistration,
  CANCEL_STILL_RUNNING,
  QR_CHECK_STILL_RUNNING,
} from '../../../src/main/graviscan/register-handlers';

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

/** The plan step is where a start that got past the guards first shows. */
const PLAN = { error: 'plan ran' };
const PLAN_RAN = { success: false, error: 'plan ran' };

describe('Start Scan guards (#506 review)', () => {
  let ipc: ReturnType<typeof createMockIpcMain>;
  let lastSession: { verifying: boolean } | null;

  beforeEach(() => {
    vi.clearAllMocks();
    _resetRegistration();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.mocked(startScanPaths.buildStartScanPlan).mockResolvedValue(PLAN as any);
    vi.mocked(startScanPaths.buildTestScanPlan).mockResolvedValue(PLAN as any);
    lastSession = null;
    ipc = createMockIpcMain();
    registerGraviScanHandlers(
      ipc as any,
      {} as any,
      () => null,
      { getScanSession: vi.fn(() => null), setScanSession: vi.fn() },
      vi.fn(() => ({ isScanning: false })) as any,
      undefined,
      {
        hooks: { openSessionRecord: vi.fn(), onSessionEnd: vi.fn() },
        getLastSession: () => lastSession,
      } as any
    );
  });

  describe('while Cancel is still stopping the scanners (item 8)', () => {
    it('refuses Start, then accepts it once the cancel has finished', async () => {
      let finish!: () => void;
      vi.mocked(sessionHandlers.cancelScan).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ success: true });
          })
      );
      const cancel = ipc.invoke('graviscan:cancel-scan');

      expect(await ipc.invoke('graviscan:start-scan', {})).toEqual({
        success: false,
        error: CANCEL_STILL_RUNNING,
      });
      expect(await ipc.invoke('graviscan:start-scan', { test: true })).toEqual({
        success: false,
        error: CANCEL_STILL_RUNNING,
      });
      expect(startScanPaths.buildStartScanPlan).not.toHaveBeenCalled();
      expect(startScanPaths.buildTestScanPlan).not.toHaveBeenCalled();

      finish();
      await cancel;
      expect(await ipc.invoke('graviscan:start-scan', {})).toEqual(PLAN_RAN);
    });

    it('accepts Start after a cancel that failed', async () => {
      vi.mocked(sessionHandlers.cancelScan).mockRejectedValueOnce(
        new Error('worker gone')
      );
      await ipc.invoke('graviscan:cancel-scan');
      expect(await ipc.invoke('graviscan:start-scan', {})).toEqual(PLAN_RAN);
    });
  });

  describe("while the last session's QR check is running (item 9)", () => {
    it('refuses Start and Test Scanners, then accepts them once the check ends', async () => {
      lastSession = { verifying: true };
      expect(await ipc.invoke('graviscan:start-scan', {})).toEqual({
        success: false,
        error: QR_CHECK_STILL_RUNNING,
      });
      expect(await ipc.invoke('graviscan:start-scan', { test: true })).toEqual({
        success: false,
        error: QR_CHECK_STILL_RUNNING,
      });
      expect(startScanPaths.buildStartScanPlan).not.toHaveBeenCalled();

      lastSession = { verifying: false };
      expect(await ipc.invoke('graviscan:start-scan', {})).toEqual(PLAN_RAN);
      expect(await ipc.invoke('graviscan:start-scan', { test: true })).toEqual(
        PLAN_RAN
      );
    });
  });
});
