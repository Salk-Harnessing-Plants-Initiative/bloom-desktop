/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * The page restoring a session it didn't start (#506 review):
 * - item 6: the page was opened while Start was still starting the
 *   scanners, so it saw no session; it picks the session up when the first
 *   image starts.
 * - item 7: the page was opened during the wait between cycles; the next
 *   cycle's first image starts that cycle on the page.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { useScanSession } from '../../../src/renderer/hooks/useScanSession';
import { WedgeProvider } from '../../../src/renderer/contexts/WedgeContext';

const CHANNELS = [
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

function params() {
  return {
    experimentId: 'exp-1',
    phenotyperId: 'pheno-1',
    waveNumber: 1,
    resolution: 1200,
    scannerIds: ['sc-1'],
    gridModes: { 'sc-1': '2grid' as const },
    saneNames: { 'sc-1': 'epkowa:usb:001:005' },
    assignmentsByScanner: {},
    isContinuous: true,
    intervalMinutes: 5,
    durationMinutes: 15,
  };
}

function wrapper({ children }: { children: ReactNode }) {
  return createElement(WedgeProvider, null, children);
}

function job(plateIndex: string, status: string) {
  return {
    scannerId: 'sc-1',
    plateIndex,
    outputPath: `/out/${plateIndex}.tif`,
    plantBarcode: `PLATE_${plateIndex}`,
    transplantDate: null,
    customNote: null,
    gridMode: '2grid',
    status,
  };
}

/** A running session as getScanStatus reports it. */
function running(extra: Record<string, unknown> = {}) {
  return {
    success: true,
    data: {
      isActive: true,
      isContinuous: true,
      intervalMs: 300000,
      scanDurationMs: 900000,
      experimentId: 'exp-1',
      phenotyperId: 'pheno-1',
      waveNumber: 1,
      sessionId: 'sess-1',
      currentCycle: 1,
      totalCycles: 3,
      coordinatorState: 'scanning',
      scanStartedAt: 1000,
      nextScanAt: null,
      jobs: {
        'sc-1:00': job('00', 'pending'),
        'sc-1:01': job('01', 'pending'),
      },
      ...extra,
    },
  };
}

const IDLE = { success: true, data: { isActive: false } };

describe('useScanSession restoring a session it did not start (#506 review)', () => {
  let listeners: Record<string, Array<(...args: unknown[]) => void>>;
  let getScanStatus: ReturnType<typeof vi.fn>;

  function fire(channel: string, data: unknown) {
    act(() => {
      (listeners[channel] || []).forEach((cb) => cb(data));
    });
  }

  /** Let pending promises (the status request) settle. */
  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  beforeEach(() => {
    listeners = {};
    localStorage.clear();
    getScanStatus = vi.fn().mockResolvedValue(IDLE);
    const gravi: Record<string, unknown> = {
      getScanStatus,
      startScan: vi.fn(),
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
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (global.window as any).electron.gravi = gravi;
  });

  afterEach(() => {
    localStorage.clear();
  });

  describe('opened while Start was still starting the scanners (item 6)', () => {
    it('shows the session once its first image starts', async () => {
      const { result } = renderHook(() => useScanSession(params()), {
        wrapper,
      });
      await settle();
      expect(result.current.isScanning).toBe(false);

      getScanStatus.mockResolvedValue(running());
      fire('ScanStarted', {
        scanner_id: 'sc-1',
        plate_index: '00',
        cycle_number: 1,
      });
      await waitFor(() => expect(result.current.isScanning).toBe(true));
      expect(Object.keys(result.current.pendingJobs).sort()).toEqual([
        'sc-1:00',
        'sc-1:01',
      ]);

      // Its images now count on the page.
      fire('ScanComplete', {
        scanner_id: 'sc-1',
        plate_index: '00',
        path: '/out/00.tif',
      });
      expect(result.current.pendingJobs['sc-1:00']).toBeUndefined();
    });

    it('does not show a test scan as a session', async () => {
      const { result } = renderHook(() => useScanSession(params()), {
        wrapper,
      });
      await settle();
      const before = getScanStatus.mock.calls.length;

      getScanStatus.mockResolvedValue(running({ isTest: true }));
      fire('ScanStarted', {
        scanner_id: 'sc-1',
        plate_index: '00',
        cycle_number: 1,
      });
      await settle();
      expect(getScanStatus).toHaveBeenCalledTimes(before + 1);
      expect(result.current.isScanning).toBe(false);
    });

    it("leaves the page's own scan alone when it started one while the status was on its way", async () => {
      const own = {
        ...params(),
        isContinuous: false,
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
      };
      const gravi = (global.window as any).electron.gravi;
      gravi.startScan.mockResolvedValue({
        success: true,
        data: { success: true, sessionId: 'own-sess', outputPaths: {} },
      });
      const { result } = renderHook(() => useScanSession(own), { wrapper });
      await settle();

      // An image starts while the page shows no session; its status
      // request is held.
      let answer!: (status: unknown) => void;
      getScanStatus.mockImplementationOnce(
        () => new Promise((resolve) => (answer = resolve))
      );
      fire('ScanStarted', {
        scanner_id: 'sc-1',
        plate_index: '00',
        cycle_number: 1,
      });

      // Meanwhile the page starts its own scan.
      await act(async () => {
        await result.current.startScan();
      });
      expect(result.current.isScanning).toBe(true);

      // The held status then reports another session.
      await act(async () => {
        answer(running());
      });
      await settle();
      expect(Object.keys(result.current.pendingJobs)).toEqual(['sc-1:00']);
      expect(result.current.totalCycles).toBe(1);
    });

    it('does not ask again while the page already shows the session', async () => {
      getScanStatus.mockResolvedValue(running());
      const { result } = renderHook(() => useScanSession(params()), {
        wrapper,
      });
      await waitFor(() => expect(result.current.isScanning).toBe(true));
      await settle();
      const before = getScanStatus.mock.calls.length;

      fire('ScanStarted', {
        scanner_id: 'sc-1',
        plate_index: '01',
        cycle_number: 1,
      });
      await settle();
      expect(getScanStatus).toHaveBeenCalledTimes(before);
    });
  });

  describe('opened during the wait between cycles (item 7)', () => {
    it("starts the next cycle on the page at that cycle's first image", async () => {
      getScanStatus.mockResolvedValue(
        running({
          currentCycle: 2,
          coordinatorState: 'waiting',
          jobs: {
            'sc-1:00': job('00', 'recorded'),
            'sc-1:01': job('01', 'recorded'),
          },
        })
      );
      const { result } = renderHook(() => useScanSession(params()), {
        wrapper,
      });
      await waitFor(() => expect(result.current.isScanning).toBe(true));
      expect(result.current.currentCycle).toBe(2);
      expect(result.current.progressByScanner['sc-1']).toBe(100);

      fire('ScanStarted', {
        scanner_id: 'sc-1',
        plate_index: '00',
        cycle_number: 3,
      });
      expect(result.current.currentCycle).toBe(3);
      expect(result.current.progressByScanner['sc-1']).toBe(0);
      expect(Object.keys(result.current.pendingJobs).sort()).toEqual([
        'sc-1:00',
        'sc-1:01',
      ]);
      expect(result.current.pendingJobs['sc-1:00'].status).toBe('pending');

      // Later images of the same cycle don't start it again.
      fire('ScanComplete', {
        scanner_id: 'sc-1',
        plate_index: '00',
        path: '/out/00.tif',
      });
      fire('ScanStarted', {
        scanner_id: 'sc-1',
        plate_index: '01',
        cycle_number: 3,
      });
      expect(result.current.pendingJobs['sc-1:00']).toBeUndefined();
      expect(result.current.progressByScanner['sc-1']).toBe(50);
    });
  });

  describe("follows the session's own mode, not the page's checkbox", () => {
    function completeBoth() {
      for (const plate of ['00', '01']) {
        fire('ScanComplete', {
          scanner_id: 'sc-1',
          plate_index: plate,
          path: `/out/${plate}.tif`,
        });
      }
    }

    it('keeps a restored continuous session running after a cycle, on an unticked page', async () => {
      const marker = 'graviscan:session-in-progress:exp-1:1';
      localStorage.setItem(marker, JSON.stringify({ expectedCycles: 3 }));
      getScanStatus.mockResolvedValue(running({ isContinuous: true }));
      const { result } = renderHook(
        () => useScanSession({ ...params(), isContinuous: false }),
        { wrapper }
      );
      await waitFor(() => expect(result.current.isScanning).toBe(true));

      completeBoth();
      expect(result.current.isScanning).toBe(true);
      // Its abnormal-termination marker stays until the session really ends.
      expect(localStorage.getItem(marker)).not.toBeNull();

      fire('CycleComplete', { cycle: 1 });
      expect(result.current.currentCycle).toBe(2);
      expect(Object.keys(result.current.pendingJobs).sort()).toEqual([
        'sc-1:00',
        'sc-1:01',
      ]);

      fire('IntervalComplete', {});
      expect(result.current.isScanning).toBe(false);
      expect(localStorage.getItem(marker)).toBeNull();
    });

    it('ends a restored single scan when its plates are done, on a ticked page', async () => {
      getScanStatus.mockResolvedValue(
        running({ isContinuous: false, totalCycles: 1 })
      );
      const { result } = renderHook(
        () => useScanSession({ ...params(), isContinuous: true }),
        { wrapper }
      );
      await waitFor(() => expect(result.current.isScanning).toBe(true));

      completeBoth();
      expect(result.current.isScanning).toBe(false);
    });

    it('uses the mode of a session picked up when its first image starts', async () => {
      const { result } = renderHook(
        () => useScanSession({ ...params(), isContinuous: false }),
        { wrapper }
      );
      await settle();

      getScanStatus.mockResolvedValue(running({ isContinuous: true }));
      fire('ScanStarted', {
        scanner_id: 'sc-1',
        plate_index: '00',
        cycle_number: 1,
      });
      await waitFor(() => expect(result.current.isScanning).toBe(true));

      completeBoth();
      expect(result.current.isScanning).toBe(true);
    });

    describe('the checkbox changing during a session the page started', () => {
      const assignments = {
        'sc-1': ['00', '01'].map((plateIndex) => ({
          plateIndex,
          plantBarcode: `PLATE_${plateIndex}`,
          transplantDate: null,
          customNote: null,
          selected: true,
        })),
      };

      async function startOwn(isContinuous: boolean) {
        const gravi = (global.window as any).electron.gravi;
        gravi.startScan.mockResolvedValue({
          success: true,
          data: { success: true, sessionId: 'own-sess', outputPaths: {} },
        });
        const hook = renderHook(
          (props: { isContinuous: boolean }) =>
            useScanSession({
              ...params(),
              assignmentsByScanner: assignments,
              isContinuous: props.isContinuous,
            }),
          { wrapper, initialProps: { isContinuous } }
        );
        await settle();
        await act(async () => {
          await hook.result.current.startScan();
        });
        expect(hook.result.current.isScanning).toBe(true);
        return hook;
      }

      it('still ends a single scan when its plates are done', async () => {
        const { result, rerender } = await startOwn(false);
        rerender({ isContinuous: true });

        completeBoth();
        expect(result.current.isScanning).toBe(false);
      });

      it('keeps a continuous scan running after a cycle', async () => {
        const { result, rerender } = await startOwn(true);
        rerender({ isContinuous: false });

        completeBoth();
        expect(result.current.isScanning).toBe(true);
      });
    });
  });
  describe("the session's own settings, for the locked form", () => {
    const assignments = {
      'sc-1': ['00', '01'].map((plateIndex) => ({
        plateIndex,
        plantBarcode: `PLATE_${plateIndex}`,
        transplantDate: '2026-12-01',
        customNote: `note ${plateIndex}`,
        selected: plateIndex === '00',
      })),
    };

    it('holds what the page started, and keeps it after the session ends', async () => {
      const gravi = (global.window as any).electron.gravi;
      gravi.startScan.mockResolvedValue({
        success: true,
        data: { success: true, sessionId: 'own-sess', outputPaths: {} },
      });
      const { result } = renderHook(
        () =>
          useScanSession({ ...params(), assignmentsByScanner: assignments }),
        { wrapper }
      );
      await settle();
      expect(result.current.sessionSettings).toBeNull();

      await act(async () => {
        await result.current.startScan();
      });
      const settings = result.current.sessionSettings;
      expect(settings).toMatchObject({
        isContinuous: true,
        intervalMinutes: 5,
        durationMinutes: 15,
        experimentId: 'exp-1',
        phenotyperId: 'pheno-1',
        waveNumber: 1,
      });
      expect(Object.keys(settings!.jobs)).toEqual(['sc-1:00']);
      expect(settings!.jobs['sc-1:00']).toMatchObject({
        plantBarcode: 'PLATE_00',
        transplantDate: '2026-12-01',
        customNote: 'note 00',
      });

      fire('IntervalComplete', {});
      expect(result.current.isScanning).toBe(false);
      expect(result.current.sessionSettings).toEqual(settings);
    });

    it('has no timing for a single scan the page started', async () => {
      const gravi = (global.window as any).electron.gravi;
      gravi.startScan.mockResolvedValue({
        success: true,
        data: { success: true, sessionId: 'own-sess', outputPaths: {} },
      });
      const { result } = renderHook(
        () =>
          useScanSession({
            ...params(),
            isContinuous: false,
            assignmentsByScanner: assignments,
          }),
        { wrapper }
      );
      await settle();
      await act(async () => {
        await result.current.startScan();
      });
      expect(result.current.sessionSettings).toMatchObject({
        isContinuous: false,
        intervalMinutes: null,
        durationMinutes: null,
      });
    });

    it('holds what the main process reports for a restored session, and applies its experiment and phenotyper', async () => {
      getScanStatus.mockResolvedValue(
        running({
          isContinuous: true,
          intervalMs: 180000,
          scanDurationMs: 3600000,
          experimentId: 'exp-9',
          phenotyperId: 'pheno-9',
          waveNumber: 4,
        })
      );
      const onRestoreSelection = vi.fn();
      const { result } = renderHook(
        () =>
          useScanSession({
            ...params(),
            isContinuous: false,
            onRestoreSelection,
          }),
        { wrapper }
      );
      await waitFor(() => expect(result.current.isScanning).toBe(true));

      expect(result.current.sessionSettings).toMatchObject({
        isContinuous: true,
        intervalMinutes: 3,
        durationMinutes: 60,
        experimentId: 'exp-9',
        phenotyperId: 'pheno-9',
        waveNumber: 4,
      });
      expect(Object.keys(result.current.sessionSettings!.jobs).sort()).toEqual([
        'sc-1:00',
        'sc-1:01',
      ]);
      expect(onRestoreSelection).toHaveBeenCalledWith({
        experimentId: 'exp-9',
        phenotyperId: 'pheno-9',
        waveNumber: 4,
      });

      fire('Cancelled', {});
      expect(result.current.sessionSettings?.intervalMinutes).toBe(3);
    });

    it('treats a restored session with no reported mode as a single scan, whatever the checkbox says', async () => {
      getScanStatus.mockResolvedValue(
        running({ isContinuous: undefined, totalCycles: 1 })
      );
      const { result } = renderHook(
        () => useScanSession({ ...params(), isContinuous: true }),
        { wrapper }
      );
      await waitFor(() => expect(result.current.isScanning).toBe(true));
      expect(result.current.sessionSettings?.isContinuous).toBe(false);

      for (const plate of ['00', '01']) {
        fire('ScanComplete', {
          scanner_id: 'sc-1',
          plate_index: plate,
          path: `/out/${plate}.tif`,
        });
      }
      expect(result.current.isScanning).toBe(false);
    });
  });
});
