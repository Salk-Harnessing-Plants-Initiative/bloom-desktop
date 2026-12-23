/**
 * Whether a GraviScan scan is starting or running, for pages that lock
 * during one: asked once on mount, and once more each time the main process
 * announces a change of scan activity — whatever the mode or outcome, with
 * or without a QR check (#584). Never polled.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useGraviScanActive } from '../../../src/renderer/hooks/useGraviScanActive';

const BUSY = { success: true, data: { busy: true } };
const IDLE = { success: true, data: { busy: false } };

describe('useGraviScanActive', () => {
  let listeners: Array<() => void>;
  let getScanActivity: ReturnType<typeof vi.fn>;
  let onScanActivityChanged: ReturnType<typeof vi.fn>;

  function announce() {
    act(() => {
      listeners.forEach((cb) => cb());
    });
  }

  beforeEach(() => {
    listeners = [];
    getScanActivity = vi.fn().mockResolvedValue(IDLE);
    onScanActivityChanged = vi.fn((cb: () => void) => {
      listeners.push(cb);
      return () => {
        listeners = listeners.filter((l) => l !== cb);
      };
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (global.window as any).electron.gravi = {
      getScanActivity,
      onScanActivityChanged,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reports a scan already running when the page opens', async () => {
    getScanActivity.mockResolvedValue(BUSY);
    const { result } = renderHook(() => useGraviScanActive());
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('notices a scan starting (from the Start click) and a Test Scan ending with no QR check', async () => {
    const { result } = renderHook(() => useGraviScanActive());
    await waitFor(() => expect(getScanActivity).toHaveBeenCalledTimes(1));
    expect(result.current).toBe(false);

    // Start accepted, scanners still initialising.
    getScanActivity.mockResolvedValue(BUSY);
    announce();
    await waitFor(() => expect(result.current).toBe(true));

    // The Test Scan's session is cleared; no verify event ever comes.
    getScanActivity.mockResolvedValue(IDLE);
    announce();
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('unlocks when a start fails', async () => {
    getScanActivity.mockResolvedValue(BUSY);
    const { result } = renderHook(() => useGraviScanActive());
    await waitFor(() => expect(result.current).toBe(true));

    getScanActivity.mockResolvedValue(IDLE);
    announce();
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('asks again on each announcement', async () => {
    renderHook(() => useGraviScanActive());
    await waitFor(() => expect(getScanActivity).toHaveBeenCalledTimes(1));
    announce();
    await waitFor(() => expect(getScanActivity).toHaveBeenCalledTimes(2));
  });

  it('does not ask again without an announcement', async () => {
    vi.useFakeTimers();
    renderHook(() => useGraviScanActive());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(getScanActivity).toHaveBeenCalledTimes(1);
  });

  it('keeps the last answer when a request fails', async () => {
    getScanActivity.mockResolvedValue(BUSY);
    const { result } = renderHook(() => useGraviScanActive());
    await waitFor(() => expect(result.current).toBe(true));

    getScanActivity.mockResolvedValue({ success: false, error: 'IPC' });
    announce();
    await waitFor(() => expect(getScanActivity).toHaveBeenCalledTimes(2));
    expect(result.current).toBe(true);
  });

  it('keeps the last answer and logs when a request is rejected', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    getScanActivity.mockResolvedValue(BUSY);
    const { result } = renderHook(() => useGraviScanActive());
    await waitFor(() => expect(result.current).toBe(true));

    getScanActivity.mockRejectedValue(new Error('IPC gone'));
    announce();
    await waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        '[GraviScan] Scan activity check failed:',
        'IPC gone'
      )
    );
    expect(result.current).toBe(true);
  });

  it('stops listening when the page closes', async () => {
    const { unmount } = renderHook(() => useGraviScanActive());
    await waitFor(() => expect(listeners).toHaveLength(1));
    unmount();
    expect(listeners).toHaveLength(0);
  });

  it('does nothing, and reports false, when disabled (other app modes)', async () => {
    const { result } = renderHook(() => useGraviScanActive(false));
    expect(result.current).toBe(false);
    expect(getScanActivity).not.toHaveBeenCalled();
    expect(onScanActivityChanged).not.toHaveBeenCalled();
  });
});
