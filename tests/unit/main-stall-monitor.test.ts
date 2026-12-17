// @vitest-environment node
/**
 * The main process records its own stalls, so a reported freeze can be
 * confirmed from the GraviScan scan log (#509).
 */
import { describe, it, expect, vi } from 'vitest';
import {
  startStallMonitor,
  STALL_CHECK_INTERVAL_MS,
  STALL_THRESHOLD_MS,
} from '../../src/main/main-stall-monitor';

/** A fake clock and a hand-driven interval timer. */
function harness() {
  let time = 1_000_000;
  let tick: (() => void) | null = null;
  const unref = vi.fn();
  const handle = { unref };
  const setIntervalFn = vi.fn((cb: () => void) => {
    tick = cb;
    return handle;
  });
  const clearIntervalFn = vi.fn();
  const log = vi.fn();
  const monitor = startStallMonitor({
    log,
    now: () => time,
    setInterval: setIntervalFn,
    clearInterval: clearIntervalFn,
  });
  /** Advance the clock by `ms`, then run the timer callback. */
  const fire = (ms: number) => {
    time += ms;
    tick?.();
  };
  return { monitor, log, fire, setIntervalFn, clearIntervalFn, handle, unref };
}

describe('startStallMonitor', () => {
  it('checks every 250 ms and treats 500 ms late as a stall', () => {
    expect(STALL_CHECK_INTERVAL_MS).toBe(250);
    expect(STALL_THRESHOLD_MS).toBe(500);
    const { setIntervalFn } = harness();
    expect(setIntervalFn).toHaveBeenCalledWith(
      expect.any(Function),
      STALL_CHECK_INTERVAL_MS
    );
  });

  it('logs nothing while the timer runs on time or slightly late', () => {
    const { log, fire } = harness();

    fire(250);
    fire(260);
    fire(250 + 499);

    expect(log).not.toHaveBeenCalled();
  });

  it('logs one line with the lateness when the timer runs 500 ms or more late', () => {
    const { log, fire } = harness();

    fire(250);
    fire(250 + 2000);

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      '[MainStall] main process blocked for ~2000 ms'
    );
  });

  it('logs each separate stall', () => {
    const { log, fire } = harness();

    fire(250 + 600);
    fire(250);
    fire(250 + 1200);

    expect(log.mock.calls).toEqual([
      ['[MainStall] main process blocked for ~600 ms'],
      ['[MainStall] main process blocked for ~1200 ms'],
    ]);
  });

  it('never keeps the process alive on its own', () => {
    const { unref } = harness();
    expect(unref).toHaveBeenCalled();
  });

  it('stop() clears the timer', () => {
    const { monitor, clearIntervalFn, handle } = harness();

    monitor.stop();

    expect(clearIntervalFn).toHaveBeenCalledWith(handle);
  });
});
