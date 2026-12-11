/**
 * getMainWindow (tests/e2e/helpers/main-window.ts): E2E tests get the app's own window
 * even when it opens after the app has launched, or after a DevTools window (#547).
 */

import { describe, it, expect } from 'vitest';
import type { Page } from '@playwright/test';
import { getMainWindow } from '../e2e/helpers/main-window';

const MAIN_URL = 'http://localhost:3000/main_window/index.html';
const DEVTOOLS_URL = 'devtools://devtools/bundled/devtools_app.html';

function fakeWindow(url: string): Page {
  return { url: () => url } as unknown as Page;
}

/** A fake app whose windows open after the given delays (ms). */
function fakeApp(opening: Array<{ url: string; afterMs: number }>) {
  const open: Page[] = [];
  for (const { url, afterMs } of opening) {
    setTimeout(() => open.push(fakeWindow(url)), afterMs);
  }
  return { windows: () => [...open] };
}

describe('getMainWindow', () => {
  it('waits for a window that opens after the app has launched', async () => {
    const app = fakeApp([{ url: MAIN_URL, afterMs: 150 }]);

    const window = await getMainWindow(app, { timeout: 2000 });

    expect(window.url()).toBe(MAIN_URL);
  });

  it('returns the app window, not a DevTools window that opened first', async () => {
    const app = fakeApp([
      { url: DEVTOOLS_URL, afterMs: 0 },
      { url: MAIN_URL, afterMs: 150 },
    ]);

    const window = await getMainWindow(app, { timeout: 2000 });

    expect(window.url()).toBe(MAIN_URL);
  });

  it('returns the first window when no app window opens in time', async () => {
    const app = fakeApp([{ url: 'about:blank', afterMs: 0 }]);

    const window = await getMainWindow(app, { timeout: 300 });

    expect(window.url()).toBe('about:blank');
  });

  it('fails with a clear message when no window opens', async () => {
    const app = fakeApp([]);

    await expect(getMainWindow(app, { timeout: 300 })).rejects.toThrow(
      'The app opened no window within 300 ms'
    );
  });
});
