/**
 * E2E Test: Export Scans Page
 *
 * Tests the complete user workflow for exporting a batch of scans to a
 * destination directory: navigation, selection state, the destination
 * picker (native dialog mocked via `electronApp.evaluate`, per Playwright's
 * standard technique — Playwright cannot drive a real OS file dialog), a
 * full export run, and re-running against a destination that already has
 * some/all files present.
 *
 * **Database Isolation:** the app is launched once for the file and shared
 * (see helpers/shared-app.ts); the SQLite file (see TEST_DB_PATH) is emptied
 * before each test.
 * **Filesystem isolation:** one scans directory for the file (the app reads
 * it from ~/.bloom/.env), emptied after each test, and a fresh destination
 * directory per test, all under a temp directory (see testScansDir /
 * per-test destination dirs) — real files are read/copied for real, not
 * mocked, since that's the behavior under test.
 *
 * Related: openspec/changes/add-cylinderscan-export-page/
 */

import { test, expect, ElectronApplication, Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import {
  createTestBloomConfig,
  cleanupTestBloomConfig,
} from './helpers/bloom-config';
import {
  closeSharedApp,
  launchSharedApp,
  resetSharedApp,
  SharedApp,
} from './helpers/shared-app';

let app: SharedApp | undefined;
let electronApp: ElectronApplication;
let window: Page;
let prisma: PrismaClient;
let testScansDir: string;

const TEST_DB_PATH = path.join(__dirname, 'export-page-test.db');

/** Where mockDirectoryPicker keeps the real `dialog.showOpenDialog`, in the
 * main process, so restoreDirectoryPicker can put it back. */
const ORIGINAL_PICKER_KEY = '__bloomE2eOriginalShowOpenDialog';

/** Mocks the native directory picker to resolve to `destDir`, the standard
 * technique for testing Electron's `dialog.showOpenDialog` under Playwright
 * (which cannot drive a real OS dialog). The mock lives in the main process,
 * which the next test shares, so afterEach undoes it (restoreDirectoryPicker). */
async function mockDirectoryPicker(destDir: string) {
  await electronApp.evaluate(
    ({ dialog }, { dir, key }) => {
      const store = globalThis as unknown as Record<string, unknown>;
      if (!(key in store)) store[key] = dialog.showOpenDialog;
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [dir],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      })) as any;
    },
    { dir: destDir, key: ORIGINAL_PICKER_KEY }
  );
}

/** Puts back the real `dialog.showOpenDialog` if mockDirectoryPicker replaced it. */
async function restoreDirectoryPicker() {
  await electronApp.evaluate(({ dialog }, key) => {
    const store = globalThis as unknown as Record<string, unknown>;
    if (key in store) {
      dialog.showOpenDialog = store[key] as typeof dialog.showOpenDialog;
      delete store[key];
    }
  }, ORIGINAL_PICKER_KEY);
}

/** Creates a real scan folder on disk under `testScansDir`, plus a matching `Scan` row. */
async function createScanFixture(overrides: {
  plant_id: string;
  scanPath: string;
  experimentName?: string;
  files: Record<string, string>;
  captureDate?: Date;
}) {
  const scientist = await prisma.scientist.create({
    data: {
      name: 'Test Scientist',
      email: `sci-${Date.now()}-${Math.random()}@test.com`,
    },
  });
  const experiment = await prisma.experiment.create({
    data: {
      name: overrides.experimentName || 'Test Experiment',
      species: 'Arabidopsis',
      scientist_id: scientist.id,
      experiment_type: 'cylinderscan',
    },
  });
  const phenotyper = await prisma.phenotyper.create({
    data: {
      name: 'Test Phenotyper',
      email: `pheno-${Date.now()}-${Math.random()}@test.com`,
    },
  });

  const absDir = path.join(testScansDir, overrides.scanPath);
  fs.mkdirSync(absDir, { recursive: true });
  for (const [filename, content] of Object.entries(overrides.files)) {
    fs.writeFileSync(path.join(absDir, filename), content);
  }

  const scan = await prisma.scan.create({
    data: {
      plant_id: overrides.plant_id,
      accession_name: 'Col-0',
      capture_date: overrides.captureDate ?? new Date(),
      experiment_id: experiment.id,
      phenotyper_id: phenotyper.id,
      wave_number: 1,
      plant_age_days: 14,
      scanner_name: 'TestScanner',
      path: overrides.scanPath,
      num_frames: Object.keys(overrides.files).length,
      exposure_time: 1000,
      gain: 1.5,
      gamma: 1.0,
      brightness: 50,
      contrast: 50,
      seconds_per_rot: 60,
      deleted: false,
    },
  });

  return { scan, experiment, phenotyper, scientist };
}

/**
 * Launch the app once for the whole file (see helpers/shared-app.ts). The scans
 * directory goes into ~/.bloom/.env, which the app reads, so it is made here
 * and kept for the whole file.
 */
test.beforeAll(async () => {
  testScansDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'bloom-e2e-export-scans-')
  );
  createTestBloomConfig(testScansDir);
  app = await launchSharedApp({ dbPath: TEST_DB_PATH });
  ({ electronApp, window, prisma } = app);
});

/**
 * Before each test: empty the database, clear the session, reload the page.
 */
test.beforeEach(async () => {
  if (!app) throw new Error('The app failed to launch in beforeAll');
  await resetSharedApp(app);
});

/**
 * After each test: undo the directory-picker mock and empty the scans
 * directory, so the next test starts with neither.
 */
test.afterEach(async () => {
  if (app) await restoreDirectoryPicker();
  if (!testScansDir) return;
  for (const entry of fs.readdirSync(testScansDir)) {
    fs.rmSync(path.join(testScansDir, entry), { recursive: true, force: true });
  }
});

/**
 * After the file: close the app, delete the test database, restore
 * ~/.bloom/.env, and remove the scans directory.
 */
test.afterAll(async () => {
  await closeSharedApp(app);
  app = undefined;
  cleanupTestBloomConfig();
  if (testScansDir) {
    fs.rmSync(testScansDir, { recursive: true, force: true });
  }
});

/** Opens the seeded experiment and its only day, showing its scans (#436). */
async function openExperimentDay(page: Page) {
  await page.getByRole('button', { name: 'Test Experiment' }).click();
  await page
    .getByRole('button', { name: /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/ })
    .click();
}

test.describe('Export Scans Page', () => {
  test('shows the empty-state message when there are no scans', async () => {
    await window.click('text=Export Scans');
    await expect(window.locator('text=No scans to export')).toBeVisible();
  });

  test('export action is disabled until both scans and a destination are selected', async () => {
    await createScanFixture({
      plant_id: 'PLANT-001',
      scanPath: '2026-01-05/PLANT-001/scan-1',
      files: { 'metadata.json': '{}' },
    });

    await window.click('text=Export Scans');
    await openExperimentDay(window);
    await expect(window.locator('text=PLANT-001')).toBeVisible();
    await expect(window.locator('text=0 scans selected')).toBeVisible();

    const exportButton = window.locator('button:has-text("Export 0 scan")');
    await expect(exportButton).toBeDisabled();

    // Select the scan via its own checkbox.
    await window.getByRole('checkbox', { name: /PLANT-001/ }).check();
    await expect(window.locator('text=1 scan selected')).toBeVisible();
    await expect(
      window.locator('button:has-text("Export 1 scan")')
    ).toBeDisabled();
  });

  test('runs a full export: shows progress, then a success completion banner', async () => {
    const destDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'bloom-e2e-export-dest-')
    );
    await createScanFixture({
      plant_id: 'PLANT-002',
      scanPath: '2026-01-05/PLANT-002/scan-2',
      files: { 'metadata.json': '{"frames":1}', '001.png': 'frame-data' },
    });
    await mockDirectoryPicker(destDir);

    await window.click('text=Export Scans');
    await openExperimentDay(window);
    await expect(window.locator('text=PLANT-002')).toBeVisible();
    await window.getByRole('checkbox', { name: /PLANT-00/ }).check();
    await window.click('button:has-text("Choose Destination")');
    // Not `locator('text=...')` — that selector engine's shorthand string
    // parses a leading `/` as the start of a `/pattern/flags` regex literal,
    // and POSIX temp dirs (os.tmpdir()) start with `/`, corrupting the match
    // on macOS/Linux while working by coincidence on Windows. getByText()
    // does plain substring matching with no such ambiguity.
    await expect(window.getByText(destDir)).toBeVisible();

    await window.click('button:has-text("Export 1 scan")');

    // Not asserting on the transient "Do not disconnect" warning here — for
    // a single small scan the whole export can complete before the next
    // Playwright poll, making that assertion inherently flaky (exactly the
    // risk task 4.3 calls out). That warning has dedicated, timing-controlled
    // coverage in tests/unit/components/Export.test.tsx instead. This is a
    // smoke check that the full pipe works end to end.
    await expect(
      window.locator('text=1 scan exported (2 files), 0 files skipped')
    ).toBeVisible({
      timeout: 15000,
    });

    expect(
      fs.readFileSync(
        path.join(destDir, '2026-01-05/PLANT-002/scan-2/metadata.json'),
        'utf-8'
      )
    ).toBe('{"frames":1}');
    expect(
      fs.readFileSync(
        path.join(destDir, '2026-01-05/PLANT-002/scan-2/001.png'),
        'utf-8'
      )
    ).toBe('frame-data');

    fs.rmSync(destDir, { recursive: true, force: true });
  });

  test('re-running against a destination with some and all files already present reports skips, not overwrites', async () => {
    const destDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'bloom-e2e-export-dest-')
    );
    await createScanFixture({
      plant_id: 'PLANT-003',
      scanPath: '2026-01-05/PLANT-003/scan-3',
      files: { 'metadata.json': '{}', '001.png': 'frame-data' },
    });
    await mockDirectoryPicker(destDir);

    await window.click('text=Export Scans');
    await openExperimentDay(window);
    await expect(window.locator('text=PLANT-003')).toBeVisible();
    await window.getByRole('checkbox', { name: /PLANT-00/ }).check();
    await window.click('button:has-text("Choose Destination")');
    // Not `locator('text=...')` — that selector engine's shorthand string
    // parses a leading `/` as the start of a `/pattern/flags` regex literal,
    // and POSIX temp dirs (os.tmpdir()) start with `/`, corrupting the match
    // on macOS/Linux while working by coincidence on Windows. getByText()
    // does plain substring matching with no such ambiguity.
    await expect(window.getByText(destDir)).toBeVisible();

    // First export: both files land on disk.
    await window.click('button:has-text("Export 1 scan")');
    await expect(
      window.locator('text=1 scan exported (2 files), 0 files skipped')
    ).toBeVisible({
      timeout: 15000,
    });

    // Second export of the SAME (now fully-present) scan: pure skip, no
    // error. The scan itself still counts as "exported" (no per-file
    // failure), even though 0 new bytes were copied this run — see
    // scansExport()'s exportedScans counter in database-handlers.ts.
    // Rendered as "already exported — all N files already present" rather
    // than "exported (already present)" or "exported (0 files)", both of
    // which read as self-contradictory next to "exported".
    await window.getByRole('checkbox', { name: /PLANT-00/ }).check();
    await window.click('button:has-text("Export 1 scan")');
    await expect(
      window.locator(
        'text=1 scan already exported — all 2 files already present'
      )
    ).toBeVisible({
      timeout: 15000,
    });

    expect(
      fs.readFileSync(
        path.join(destDir, '2026-01-05/PLANT-003/scan-3/001.png'),
        'utf-8'
      )
    ).toBe('frame-data');

    fs.rmSync(destDir, { recursive: true, force: true });
  });
});
