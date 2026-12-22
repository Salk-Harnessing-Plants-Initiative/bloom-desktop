/**
 * E2E Test Helper: one app per test file
 *
 * Launching Electron and waiting for it to be ready takes about 3 s, and most
 * test files did it before every test. A file that uses this helper launches the
 * app once, in `beforeAll`, and resets it before each test instead:
 *
 * - every table of the test database is emptied, so each test starts from the
 *   same empty database it would have had from a fresh copy of the template;
 * - the main process's session state (`session:reset`) is cleared;
 * - the page is reloaded, so no React state carries over from the last test.
 *
 * Use it only for tests that don't need a fresh main process: a test that checks
 * startup, or changes `~/.bloom/.env` (which the app reads when it starts), keeps
 * launching its own app.
 */

import {
  _electron as electron,
  ElectronApplication,
  Page,
} from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { waitForAppReady } from './app-ready';
import { closeElectronApp } from './electron-cleanup';
import { getMainWindow } from './main-window';
import { resetTestDatabase, TemplateKind } from './test-database';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const electronPath: string = require('electron');

const APP_ROOT = path.join(__dirname, '..', '..', '..');
const LOAD_TIMEOUT_MS = 30000;

/** Tables the reset leaves alone: SQLite's own, and Prisma's migration history. */
const KEPT_TABLES = /^(sqlite_|_prisma_migrations$)/;

export interface SharedApp {
  electronApp: ElectronApplication;
  window: Page;
  prisma: PrismaClient;
  dbPath: string;
}

export interface LaunchSharedAppOptions {
  /** The test database file. It is replaced with a fresh template copy first. */
  dbPath: string;
  /** Which template database to copy (see test-database.ts). Default: `push`. */
  template?: TemplateKind;
  /** Extra environment variables for the app, e.g. `{ GRAVISCAN_MOCK: 'true' }`. */
  env?: Record<string, string>;
}

/**
 * Copy a fresh test database, connect to it, and launch the app on it. Call it
 * from `beforeAll`, after `createTestBloomConfig()`.
 */
export async function launchSharedApp({
  dbPath,
  template = 'push',
  env = {},
}: LaunchSharedAppOptions): Promise<SharedApp> {
  resetTestDatabase(dbPath, template);
  const dbUrl = `file:${dbPath}`;

  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  let electronApp: ElectronApplication | undefined;
  try {
    await prisma.$connect();

    const args = [path.join(APP_ROOT, '.webpack/main/index.js')];
    if (process.platform === 'linux' && process.env.CI === 'true') {
      args.push('--no-sandbox');
    }
    electronApp = await electron.launch({
      executablePath: electronPath,
      args,
      cwd: APP_ROOT,
      env: {
        ...process.env,
        ...env,
        BLOOM_DATABASE_URL: dbUrl,
        NODE_ENV: 'test',
      } as Record<string, string>,
    });

    const window = await getMainWindow(electronApp);
    await window.waitForLoadState('domcontentloaded', {
      timeout: LOAD_TIMEOUT_MS,
    });
    await waitForAppReady(window);

    return { electronApp, window, prisma, dbPath };
  } catch (error) {
    // The caller gets no SharedApp to close, so close what was started here
    // (the app and its child processes) before passing the error on.
    await closeElectronApp(electronApp);
    await prisma.$disconnect();
    throw error;
  }
}

/**
 * Delete every row of every table, in one transaction. Foreign keys are checked
 * only at commit (`defer_foreign_keys`), when no rows are left, so the order of
 * the deletes doesn't matter.
 */
export async function emptyTestDatabase(prisma: PrismaClient): Promise<void> {
  const tables = await prisma.$queryRawUnsafe<{ name: string }[]>(
    "SELECT name FROM sqlite_master WHERE type = 'table'"
  );
  const names = tables.map((t) => t.name).filter((n) => !KEPT_TABLES.test(n));
  await prisma.$transaction([
    prisma.$executeRawUnsafe('PRAGMA defer_foreign_keys = ON'),
    ...names.map((name) =>
      prisma.$executeRawUnsafe(`DELETE FROM "${name.replace(/"/g, '""')}"`)
    ),
  ]);
}

/**
 * Put the app back to the state a fresh launch would give: an empty database,
 * a cleared session, and a freshly loaded page. Call it from `beforeEach`.
 */
export async function resetSharedApp(app: SharedApp): Promise<void> {
  // A dialog handler a failed test left behind (window.once('dialog', ...))
  // would otherwise answer the next test's dialog.
  app.window.removeAllListeners('dialog');
  await emptyTestDatabase(app.prisma);
  await resetSession(app.window);
  await app.window.reload({ waitUntil: 'domcontentloaded' });
  // Capture Scan saves its form to the session 300 ms after a change. A save
  // the last test left pending can land after the first reset; the reload has
  // dropped it now, and the home page doesn't read the session, so clear again.
  await resetSession(app.window);
  await waitForAppReady(app.window);
}

function resetSession(window: Page): Promise<void> {
  return window.evaluate(() =>
    (
      window as unknown as { electron: { session: { reset(): Promise<void> } } }
    ).electron.session.reset()
  );
}

/**
 * Disconnect, close the app, and delete the test database. Call it from
 * `afterAll`, before `cleanupTestBloomConfig()`. Safe if the launch failed
 * part-way (`app` undefined).
 */
export async function closeSharedApp(
  app: SharedApp | undefined
): Promise<void> {
  if (!app) return;
  try {
    await app.prisma.$disconnect();
  } finally {
    await closeElectronApp(app.electronApp);
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      fs.rmSync(app.dbPath + suffix, { force: true });
    }
  }
}
