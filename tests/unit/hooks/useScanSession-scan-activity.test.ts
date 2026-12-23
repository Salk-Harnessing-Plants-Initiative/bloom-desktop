/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Capture Scan follows the main process's scan activity (#584):
 * - its session ends whenever the main process's does, including a
 *   session-wide failure, which sends only a scan-error;
 * - a restored session's wave is handed to the page with its experiment
 *   and phenotyper;
 * - the interval and duration are remembered when a continuous scan is
 *   started, not while they are typed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { useScanSession } from '../../../src/renderer/hooks/useScanSession';
import { WedgeProvider } from '../../../src/renderer/contexts/WedgeContext';

const CHANNELS = [
  'ScanActivityChanged',
  'ScanStarted',
  'ScanComplete',
  'ScanError',
  'CycleComplete',
  'IntervalComplete',
  'Cancelled',
  'WedgeDetected',
  'IntervalStart',
  'IntervalWaiting',
  'Overtime',
  'VerifyStarted',
  'VerifyResult',
  'VerifyComplete',
];

const INTERVAL_KEY = 'graviscan:scanInterval';
const DURATION_KEY = 'graviscan:scanDuration';

function params() {
  return {
    experimentId: 'exp-1',
    phenotyperId: 'pheno-1',
    waveNumber: 1,
    resolution: 1200,
    scannerIds: ['sc-1'],
    gridModes: { 'sc-1': '2grid' as const },
    saneNames: { 'sc-1': 'epkowa:usb:001:005' },
    assignmentsByScanner: {
      'sc-1': [
        {
          plateIndex: '00',
          plantBarcode: 'PLATE_00',
          transplantDate: null,
          customNote: null,
          selected: true,
        },
      ],
    },
    isContinuous: true,
    intervalMinutes: 5,
    durationMinutes: 15,
  };
}

function wrapper({ children }: { children: ReactNode }) {
  return createElement(WedgeProvider, null, children);
}

function running(extra: Record<string, unknown> = {}) {
  return {
    success: true,
    data: {
      isActive: true,
      isContinuous: true,
      intervalMs: 300000,
      scanDurationMs: 900000,
      experimentId: 'exp-9',
      phenotyperId: 'pheno-9',
      waveNumber: 4,
      sessionId: 'sess-1',
      currentCycle: 1,
      totalCycles: 3,
      coordinatorState: 'scanning',
      jobs: {
        'sc-1:00': {
          scannerId: 'sc-1',
          plateIndex: '00',
          outputPath: '/out/00.tif',
          plantBarcode: 'PLATE_00',
          transplantDate: null,
          customNote: null,
          gridMode: '2grid',
          status: 'pending',
        },
      },
      ...extra,
    },
  };
}

describe('useScanSession and the main process scan activity (#584)', () => {
  let listeners: Record<string, Array<(...args: unknown[]) => void>>;
  let gravi: Record<string, any>;

  function fire(channel: string, data?: unknown) {
    act(() => {
      (listeners[channel] || []).forEach((cb) => cb(data));
    });
  }

  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  beforeEach(() => {
    listeners = {};
    localStorage.clear();
    gravi = {
      getScanStatus: vi
        .fn()
        .mockResolvedValue({ success: true, data: { isActive: false } }),
      getScanActivity: vi
        .fn()
        .mockResolvedValue({ success: true, data: { busy: true } }),
      startScan: vi.fn().mockResolvedValue({
        success: true,
        data: { success: true, sessionId: 'own', outputPaths: {} },
      }),
      cancelScan: vi.fn(),
    };
    for (const name of CHANNELS) {
      gravi[`on${name}`] = vi.fn((cb: (...args: unknown[]) => void) => {
        (listeners[name] ??= []).push(cb);
        return () => {
          listeners[name] = listeners[name].filter((l) => l !== cb);
        };
      });
    }
    (global.window as any).electron.gravi = gravi;
  });

  afterEach(() => {
    localStorage.clear();
  });

  describe('ending with the main process', () => {
    it('ends the session after a session-wide failure, keeping the error', async () => {
      gravi.getScanStatus.mockResolvedValue(running());
      const { result } = renderHook(() => useScanSession(params()), {
        wrapper,
      });
      await waitFor(() => expect(result.current.isScanning).toBe(true));

      fire('ScanError', { scannerId: null, error: 'All scanners failed' });
      expect(result.current.isScanning).toBe(true);

      gravi.getScanActivity.mockResolvedValue({
        success: true,
        data: { busy: false },
      });
      fire('ScanActivityChanged');

      await waitFor(() => expect(result.current.isScanning).toBe(false));
      expect(result.current.error).toBe('All scanners failed');
      expect(result.current.sessionSettings?.intervalMinutes).toBe(5);
    });

    it('keeps the session while the main process is still busy', async () => {
      gravi.getScanStatus.mockResolvedValue(running());
      const { result } = renderHook(() => useScanSession(params()), {
        wrapper,
      });
      await waitFor(() => expect(result.current.isScanning).toBe(true));

      fire('ScanActivityChanged');
      await settle();

      expect(gravi.getScanActivity).toHaveBeenCalled();
      expect(result.current.isScanning).toBe(true);
    });

    it('asks nothing while the page shows no session', async () => {
      renderHook(() => useScanSession(params()), { wrapper });
      await settle();

      fire('ScanActivityChanged');
      await settle();

      expect(gravi.getScanActivity).not.toHaveBeenCalled();
    });
  });

  it("hands the page a restored session's wave with its experiment and phenotyper", async () => {
    gravi.getScanStatus.mockResolvedValue(running());
    const onRestoreSelection = vi.fn();
    const { result } = renderHook(
      () => useScanSession({ ...params(), onRestoreSelection }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.isScanning).toBe(true));

    expect(onRestoreSelection).toHaveBeenCalledWith({
      experimentId: 'exp-9',
      phenotyperId: 'pheno-9',
      waveNumber: 4,
    });
  });

  describe('remembering the timing on Start', () => {
    it('remembers the interval and duration a continuous scan starts with', async () => {
      const { result } = renderHook(() => useScanSession(params()), {
        wrapper,
      });
      await settle();

      await act(async () => {
        await result.current.startScan();
      });

      expect(localStorage.getItem(INTERVAL_KEY)).toBe('5');
      expect(localStorage.getItem(DURATION_KEY)).toBe('15');
    });

    it('remembers nothing for a single scan', async () => {
      const { result } = renderHook(
        () => useScanSession({ ...params(), isContinuous: false }),
        { wrapper }
      );
      await settle();

      await act(async () => {
        await result.current.startScan();
      });

      expect(localStorage.getItem(INTERVAL_KEY)).toBeNull();
      expect(localStorage.getItem(DURATION_KEY)).toBeNull();
    });
  });
});
