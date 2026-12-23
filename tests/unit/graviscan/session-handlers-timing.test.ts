// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Continuous-scan timing the main process accepts (same limits as the rig:
 * interval 3–120 minutes, duration 1–1,440 minutes, whole seconds), and the
 * session's mode and timing as getScanStatus reports them to a page that
 * restores the session.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/main/graviscan/scan-logger', () => ({
  scanLog: vi.fn(),
  cleanupOldLogs: vi.fn(),
  closeScanLog: vi.fn(),
}));

import {
  startScan,
  getScanStatus,
  TIMING_OUT_OF_RANGE,
} from '../../../src/main/graviscan/session-handlers';

const TIMING_ERROR = TIMING_OUT_OF_RANGE;

function createCoordinator() {
  return {
    isScanning: false,
    initialize: vi.fn().mockResolvedValue(undefined),
    startNewSession: vi.fn(),
    // Still scanning, so the session stays active for getScanStatus.
    scanOnce: vi.fn(() => new Promise<void>(() => {})),
    scanInterval: vi.fn(() => new Promise<void>(() => {})),
    cancelAll: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
    on: vi.fn().mockReturnThis(),
    hasWorker: vi.fn().mockReturnValue(true),
    addScanner: vi.fn().mockResolvedValue(undefined),
    stopScanner: vi.fn().mockResolvedValue(undefined),
    getScannerStatuses: vi.fn(() => []),
  };
}

/** Session functions that keep what startScan sets, like the real ones. */
function createSessionFns() {
  let session: any = null;
  return {
    getScanSession: vi.fn(() => session),
    setScanSession: vi.fn((s: any) => {
      session = s;
    }),
  };
}

const baseParams = {
  scanners: [
    {
      scannerId: 's1',
      saneName: 'epkowa:interpreter:001:002',
      plates: [
        {
          plate_index: '00',
          grid_mode: '2grid',
          resolution: 600,
          output_path: '/tmp/scan',
          plate_barcode: 'PLATE_A',
          transplant_date: '2026-12-01',
          custom_note: 'note A',
        },
      ],
    },
  ],
  metadata: {
    experimentId: 'exp-1',
    phenotyperId: 'pheno-1',
    resolution: 600,
  },
};

function withInterval(intervalSeconds: unknown, durationSeconds: unknown) {
  return {
    ...baseParams,
    interval: { intervalSeconds, durationSeconds } as any,
  };
}

describe('startScan timing limits', () => {
  it('states the limits, built from the timing constants', () => {
    expect(TIMING_OUT_OF_RANGE).toBe(
      'Interval must be 3–120 minutes and duration 1–1,440 minutes.'
    );
  });

  let coordinator: ReturnType<typeof createCoordinator>;
  let sessionFns: ReturnType<typeof createSessionFns>;
  let openSessionRecord: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    coordinator = createCoordinator();
    sessionFns = createSessionFns();
    openSessionRecord = vi.fn().mockResolvedValue({ sessionId: 'sess-1' });
  });

  async function start(params: any) {
    return startScan(coordinator as any, params, sessionFns, vi.fn(), {
      openSessionRecord,
    } as any);
  }

  it.each([
    ['a fractional interval', 180.5, 3600],
    ['a non-numeric interval', 'x', 3600],
    ['a NaN interval', NaN, 3600],
    ['an infinite interval', Infinity, 3600],
    ['an interval under 3 minutes', 179, 3600],
    ['an interval over 120 minutes', 7201, 86400],
    ['a zero interval', 0, 3600],
    ['a duration under 1 minute', 180, 59],
    ['a duration over 24 hours', 180, 86401],
    ['a fractional duration', 180, 3600.5],
    ['an infinite duration', 180, Infinity],
    ['an interval that is not whole minutes', 200, 3600],
    ['a duration that is not whole minutes', 300, 3630],
  ])(
    'refuses %s before any session or row exists',
    async (_name, intervalSeconds, durationSeconds) => {
      const result = await start(
        withInterval(intervalSeconds, durationSeconds)
      );

      expect(result).toEqual({ success: false, error: TIMING_ERROR });
      expect(openSessionRecord).not.toHaveBeenCalled();
      expect(coordinator.initialize).not.toHaveBeenCalled();
      expect(sessionFns.getScanSession()).toBeNull();
    }
  );

  it.each([
    ['the shortest interval and duration', 180, 60],
    ['the longest interval and duration', 7200, 86400],
  ])('accepts %s', async (_name, intervalSeconds, durationSeconds) => {
    const result = await start(withInterval(intervalSeconds, durationSeconds));
    expect(result.success).toBe(true);
  });

  it('starts a 5-minute interval over an hour as 12 cycles', async () => {
    const result = await start(withInterval(300, 3600));

    expect(result.success).toBe(true);
    expect(sessionFns.getScanSession().totalCycles).toBe(12);
    expect(coordinator.scanInterval).toHaveBeenCalledWith(
      expect.any(Map),
      300000,
      3600000
    );
  });

  it('does not check timing for a single scan', async () => {
    const result = await start(baseParams);
    expect(result.success).toBe(true);
    expect(coordinator.scanOnce).toHaveBeenCalled();
  });
});

describe("getScanStatus reports the session's mode and timing", () => {
  it('reports a continuous session with its interval, duration and plates', async () => {
    const sessionFns = createSessionFns();
    await startScan(
      createCoordinator() as any,
      withInterval(180, 3600),
      sessionFns,
      vi.fn()
    );

    const status = getScanStatus(sessionFns);

    expect(status.isActive).toBe(true);
    expect(status.isContinuous).toBe(true);
    expect(status.intervalMs).toBe(180000);
    expect(status.scanDurationMs).toBe(3600000);
    expect(status.jobs['s1:00']).toMatchObject({
      plantBarcode: 'PLATE_A',
      transplantDate: '2026-12-01',
      customNote: 'note A',
    });
  });

  it('reports a single session as not continuous', async () => {
    const sessionFns = createSessionFns();
    await startScan(
      createCoordinator() as any,
      baseParams,
      sessionFns,
      vi.fn()
    );

    const status = getScanStatus(sessionFns);

    expect(status.isActive).toBe(true);
    expect(status.isContinuous).toBe(false);
    expect(status.intervalMs).toBe(0);
    expect(status.scanDurationMs).toBe(0);
  });
});
