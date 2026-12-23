/**
 * Whether a GraviScan scan session is running, for pages other than
 * Capture Scan: asked once on mount, and once more after each session
 * event, for single and continuous scans alike. Never polled.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useGraviScanActive } from '../../../src/renderer/hooks/useGraviScanActive';

const EVENTS = [
  'ScanStarted',
  'IntervalStart',
  'IntervalComplete',
  'Cancelled',
  'VerifyComplete',
  'ScanError',
];

const ACTIVE = { success: true, data: { isActive: true } };
const IDLE = { success: true, data: { isActive: false } };

describe('useGraviScanActive', () => {
  let listeners: Record<string, Array<(data?: unknown) => void>>;
  let getScanStatus: ReturnType<typeof vi.fn>;

  function fire(event: string, data: unknown = {}) {
    act(() => {
      (listeners[event] ?? []).forEach((cb) => cb(data));
    });
  }

  beforeEach(() => {
    listeners = {};
    getScanStatus = vi.fn().mockResolvedValue(IDLE);
    const gravi: Record<string, unknown> = { getScanStatus };
    for (const name of EVENTS) {
      gravi[`on${name}`] = vi.fn((cb: (data?: unknown) => void) => {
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
    vi.useRealTimers();
  });

  it('reports a scan already running when the page opens', async () => {
    getScanStatus.mockResolvedValue(ACTIVE);
    const { result } = renderHook(() => useGraviScanActive());
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('notices a single scan starting and ending, from events', async () => {
    const { result } = renderHook(() => useGraviScanActive());
    await waitFor(() => expect(getScanStatus).toHaveBeenCalledTimes(1));
    expect(result.current).toBe(false);

    getScanStatus.mockResolvedValue(ACTIVE);
    fire('ScanStarted');
    await waitFor(() => expect(result.current).toBe(true));

    getScanStatus.mockResolvedValue(IDLE);
    fire('VerifyComplete');
    await waitFor(() => expect(result.current).toBe(false));
  });

  it.each(EVENTS)('asks again after %s', async (event) => {
    renderHook(() => useGraviScanActive());
    await waitFor(() => expect(getScanStatus).toHaveBeenCalledTimes(1));
    fire(event);
    await waitFor(() => expect(getScanStatus).toHaveBeenCalledTimes(2));
  });

  it('does not ask again without an event', async () => {
    vi.useFakeTimers();
    renderHook(() => useGraviScanActive());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(getScanStatus).toHaveBeenCalledTimes(1);
  });

  it('keeps its last answer when a status request fails', async () => {
    getScanStatus.mockResolvedValue(ACTIVE);
    const { result } = renderHook(() => useGraviScanActive());
    await waitFor(() => expect(result.current).toBe(true));

    getScanStatus.mockResolvedValue({ success: false, error: 'IPC closed' });
    fire('IntervalStart');
    await waitFor(() => expect(getScanStatus).toHaveBeenCalledTimes(2));
    expect(result.current).toBe(true);
  });

  it('does nothing when disabled (another app mode)', () => {
    const { result } = renderHook(() => useGraviScanActive(false));
    expect(result.current).toBe(false);
    expect(getScanStatus).not.toHaveBeenCalled();
    for (const name of EVENTS) expect(listeners[name]).toBeUndefined();
  });

  it('stops listening on unmount', async () => {
    const { unmount } = renderHook(() => useGraviScanActive());
    await waitFor(() => expect(getScanStatus).toHaveBeenCalledTimes(1));
    unmount();
    for (const name of EVENTS) expect(listeners[name]).toEqual([]);
  });
});
