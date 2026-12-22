/**
 * E2E Test Helper: Electron Cleanup
 *
 * Provides robust cleanup utilities for E2E tests to prevent race conditions
 * between tests when launching multiple Electron instances.
 *
 * ROOT CAUSE: `electronApp.close()` returns before the Electron process fully
 * terminates. The next test's `electron.launch()` may fail or timeout if the
 * previous instance is still shutting down.
 *
 * SOLUTION: Wait for the process to actually exit before proceeding.
 *
 * `electronApp.close()` can also never return, when the app hangs while
 * quitting. That held a test's afterEach past Playwright's 60 s limit and
 * failed a whole CI shard although every test passed. So close() is given
 * ELECTRON_CLOSE_TIMEOUT_MS, then the process is checked and force-killed
 * like any other that doesn't exit in time.
 */

import { ElectronApplication } from '@playwright/test';

/** How long to wait for electronApp.close() before moving on to the PID check. */
export const ELECTRON_CLOSE_TIMEOUT_MS = 15_000;

/**
 * Safely close an Electron app and wait for the process to fully terminate.
 *
 * @param electronApp - The Playwright ElectronApplication instance
 * @param options - Configuration options
 * @returns Promise that resolves when the app is fully closed
 */
export async function closeElectronApp(
  electronApp: ElectronApplication | undefined,
  options: {
    /** Timeout in ms to wait for graceful close before force killing (default: 5000) */
    timeout?: number;
    /** Whether to log progress (default: false) */
    verbose?: boolean;
    /** Timeout in ms to wait for electronApp.close() (default: ELECTRON_CLOSE_TIMEOUT_MS) */
    closeTimeout?: number;
  } = {}
): Promise<void> {
  const {
    timeout = 5000,
    verbose = false,
    closeTimeout = ELECTRON_CLOSE_TIMEOUT_MS,
  } = options;

  if (!electronApp) {
    if (verbose) console.log('[Cleanup] No Electron app to close');
    return;
  }

  try {
    // Get process info before closing
    const pid = electronApp.process()?.pid;
    if (verbose) console.log(`[Cleanup] Closing Electron app (PID: ${pid})`);

    // Request graceful close, but don't wait forever: if the app hangs while
    // quitting, fall through to the PID check below, which force-kills it.
    const closed = await closeWithin(electronApp, closeTimeout);
    if (!closed) {
      // Always logged: a quit that hangs is an app problem worth seeing in CI.
      console.warn(
        `[Cleanup] electronApp.close() did not finish within ${closeTimeout}ms; checking the process instead`
      );
    }

    // Wait for process to actually exit
    if (pid) {
      await waitForProcessExit(pid, timeout, verbose);
    }

    if (verbose) console.log('[Cleanup] Electron app closed successfully');
  } catch (error) {
    if (verbose) {
      console.warn(
        '[Cleanup] Error during close:',
        error instanceof Error ? error.message : error
      );
    }
    // Continue - process may have already exited
  }

  // Wait for Electron child processes (GPU, Renderer, Utility) to fully terminate.
  // The main process exits first, but child processes may still be shutting down.
  // Without this delay, the next test's electron.launch() can fail due to
  // resource contention (port conflicts, file locks, IPC channel issues).
  // 500ms is sufficient for both local and slower CI runners.
  await sleep(500);
}

/**
 * Call electronApp.close() and wait at most `ms` for it.
 *
 * @returns true if close() finished in time, false if it timed out. A close()
 *   that rejects rethrows, for the caller's catch.
 */
async function closeWithin(
  electronApp: ElectronApplication,
  ms: number
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const finished = electronApp.close().then(() => true as const);
  // Don't leave a late rejection unhandled once we've stopped waiting.
  finished.catch((): void => undefined);
  try {
    return await Promise.race([finished, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wait for a process to exit by polling.
 *
 * @param pid - Process ID to wait for
 * @param timeout - Maximum time to wait in ms
 * @param verbose - Whether to log progress
 */
async function waitForProcessExit(
  pid: number,
  timeout: number,
  verbose: boolean
): Promise<void> {
  const startTime = Date.now();
  const pollInterval = 100; // ms

  while (Date.now() - startTime < timeout) {
    if (!isProcessRunning(pid)) {
      if (verbose) console.log(`[Cleanup] Process ${pid} exited`);
      return;
    }
    await sleep(pollInterval);
  }

  // Process didn't exit in time, try to force kill
  if (verbose) {
    console.warn(
      `[Cleanup] Process ${pid} didn't exit in ${timeout}ms, force killing`
    );
  }
  try {
    process.kill(pid, 'SIGKILL');
    // Wait a bit more for force kill to take effect
    await sleep(500);
  } catch {
    // Process may have already exited
  }
}

/**
 * Check if a process is still running.
 *
 * @param pid - Process ID to check
 * @returns true if process is running, false otherwise
 */
function isProcessRunning(pid: number): boolean {
  try {
    // Sending signal 0 doesn't kill the process but checks if it exists
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sleep for a specified duration.
 *
 * @param ms - Milliseconds to sleep
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
