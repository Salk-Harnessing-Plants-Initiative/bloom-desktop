/**
 * Record main-process stalls.
 *
 * A timer ticks every `STALL_CHECK_INTERVAL_MS`. When a tick runs
 * `STALL_THRESHOLD_MS` or more late, something held the event loop for that
 * long (for example a synchronous `lsusb`, #509), and one line is logged with
 * the lateness. The caller's log sink has the timestamp, so the line lines up
 * with the scan events around it.
 *
 * Pure apart from the injected clock, timer and sink; the timer is unref'd so
 * it never keeps the process alive.
 */

export const STALL_CHECK_INTERVAL_MS = 250;
export const STALL_THRESHOLD_MS = 500;

interface TimerHandle {
  unref?: () => unknown;
}

export interface StallMonitorOptions {
  log: (message: string) => void;
  now?: () => number;
  setInterval?: (cb: () => void, ms: number) => TimerHandle;
  clearInterval?: (handle: TimerHandle) => void;
}

export interface StallMonitor {
  stop(): void;
}

export function startStallMonitor(opts: StallMonitorOptions): StallMonitor {
  const now = opts.now ?? Date.now;
  const setIntervalFn =
    opts.setInterval ??
    ((cb: () => void, ms: number) => setInterval(cb, ms) as TimerHandle);
  const clearIntervalFn =
    opts.clearInterval ??
    ((handle: TimerHandle) =>
      clearInterval(handle as ReturnType<typeof setInterval>));

  let last = now();
  const handle = setIntervalFn(() => {
    const t = now();
    const lateness = t - last - STALL_CHECK_INTERVAL_MS;
    last = t;
    if (lateness >= STALL_THRESHOLD_MS) {
      opts.log(
        `[MainStall] main process blocked for ~${Math.round(lateness)} ms`
      );
    }
  }, STALL_CHECK_INTERVAL_MS);
  handle.unref?.();

  return {
    stop: () => clearIntervalFn(handle),
  };
}
