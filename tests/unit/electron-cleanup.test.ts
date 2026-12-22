/**
 * Unit tests for closeElectronApp's limit on electronApp.close().
 *
 * The fake apps here have no process (pid undefined), so these tests never
 * start, signal or kill a real process.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ElectronApplication } from '@playwright/test';
import { closeElectronApp } from '../e2e/helpers/electron-cleanup';

/** Long enough for the close limit plus the 500 ms settle sleep. */
const TEST_TIMEOUT_MS = 5_000;
const SHORT_CLOSE_TIMEOUT_MS = 100;

function fakeApp(close: () => Promise<void>): ElectronApplication {
  return {
    close,
    process: () => ({ pid: undefined as number | undefined }),
  } as unknown as ElectronApplication;
}

describe('closeElectronApp', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(
    'returns when close() never finishes, after the close limit',
    async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = fakeApp(() => new Promise<void>(() => {}));

      const start = Date.now();
      await closeElectronApp(app, { closeTimeout: SHORT_CLOSE_TIMEOUT_MS });
      const elapsed = Date.now() - start;

      expect(elapsed).toBeGreaterThanOrEqual(SHORT_CLOSE_TIMEOUT_MS);
      expect(elapsed).toBeLessThan(TEST_TIMEOUT_MS);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('did not finish within 100ms')
      );
    },
    TEST_TIMEOUT_MS
  );

  it(
    'does not warn when close() finishes in time',
    async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const close = vi.fn(() => Promise.resolve());

      await closeElectronApp(fakeApp(close), {
        closeTimeout: SHORT_CLOSE_TIMEOUT_MS,
      });

      expect(close).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalled();
    },
    TEST_TIMEOUT_MS
  );

  it(
    'does not throw when close() rejects',
    async () => {
      const app = fakeApp(() => Promise.reject(new Error('already closed')));

      await expect(
        closeElectronApp(app, { closeTimeout: SHORT_CLOSE_TIMEOUT_MS })
      ).resolves.toBeUndefined();
    },
    TEST_TIMEOUT_MS
  );

  it('does nothing for an app that never launched', async () => {
    await expect(closeElectronApp(undefined)).resolves.toBeUndefined();
  });
});
