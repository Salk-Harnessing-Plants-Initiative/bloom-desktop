/**
 * E2E Test Helper: the app's main window
 *
 * `electronApp.windows()` lists the windows open at that moment. Right after launch,
 * on a slow CI runner, the app may not have opened its window yet: the list is empty
 * and the test fails with "Cannot read properties of undefined". `firstWindow()` is no
 * fix on its own, because it can return a DevTools window. So wait for the window
 * that loads the app itself, from the webpack dev server on localhost (#547).
 */

import type { ElectronApplication, Page } from '@playwright/test';

/** How long to wait for the app to open its window. */
const MAIN_WINDOW_TIMEOUT_MS = 30000;
/** How often to look again while waiting. */
const POLL_INTERVAL_MS = 100;

const isAppWindow = (window: Page) => window.url().includes('localhost');

/**
 * Wait until the app's own window is open, and return it.
 *
 * If no window loads from localhost in time but another window is open, that window
 * is returned, as the tests did before this helper. With no window at all, it throws.
 * If the app exits first (a crash at startup), it throws at once with the exit code or
 * signal, instead of waiting out the timeout on every test.
 *
 * @param electronApp - The launched app (only `windows()` and `process()` are used)
 * @param options.timeout - Max time to wait in ms (default: 30000)
 */
export async function getMainWindow(
  electronApp: Pick<ElectronApplication, 'windows' | 'process'>,
  options: { timeout?: number } = {}
): Promise<Page> {
  const { timeout = MAIN_WINDOW_TIMEOUT_MS } = options;
  const deadline = Date.now() + timeout;

  for (;;) {
    const windows = electronApp.windows();
    const appWindow = windows.find(isAppWindow);
    if (appWindow) return appWindow;
    const { exitCode, signalCode } = electronApp.process();
    if (exitCode !== null || signalCode !== null) {
      const how =
        exitCode !== null ? `code ${exitCode}` : `signal ${signalCode}`;
      throw new Error(`The app exited (${how}) before opening a window`);
    }
    if (Date.now() >= deadline) {
      if (windows[0]) return windows[0];
      throw new Error(`The app opened no window within ${timeout} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}
