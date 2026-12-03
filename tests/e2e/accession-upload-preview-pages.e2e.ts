/**
 * E2E Test: Accession upload preview pages
 *
 * The upload preview shows 100 rows at a time. A problem on another page is reached
 * through its row link and fixed there, and blank rows are deleted in the preview,
 * leaving only the other rows to upload.
 *
 * **PREREQUISITES:** the Electron Forge dev server is running (`npm run start`).
 *
 * **Database isolation:** tests/e2e/upload-preview-pages-test.db, made fresh for each
 * test through BLOOM_DATABASE_URL.
 */

import {
  test,
  expect,
  _electron as electron,
  ElectronApplication,
  Page,
} from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import * as path from 'path';
import * as os from 'os';
import * as XLSX from 'xlsx';
import * as fs from 'fs';
import { closeElectronApp } from './helpers/electron-cleanup';
import { waitForAppReady } from './helpers/app-ready';
import {
  createTestBloomConfig,
  cleanupTestBloomConfig,
} from './helpers/bloom-config';
import { resetTestDatabase } from './helpers/test-database';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const electronPath: string = require('electron');

let electronApp: ElectronApplication;
let window: Page;
let prisma: PrismaClient;

const TEST_DB_PATH = path.join(__dirname, 'upload-preview-pages-test.db');
const TEST_DB_URL = `file:${TEST_DB_PATH}`;

const LARGE_BATCH_FILE = path.join(
  __dirname,
  '../fixtures/excel/large-batch.xlsx'
);

async function launchElectronApp() {
  const appRoot = path.join(__dirname, '../..');
  const args = [path.join(appRoot, '.webpack/main/index.js')];
  if (process.platform === 'linux' && process.env.CI === 'true') {
    args.push('--no-sandbox');
  }
  electronApp = await electron.launch({
    executablePath: electronPath,
    args,
    cwd: appRoot,
    env: {
      ...process.env,
      BLOOM_DATABASE_URL: TEST_DB_URL,
      NODE_ENV: 'test',
    } as Record<string, string>,
  });
  // Filter for localhost to avoid the DevTools window.
  const windows = await electronApp.windows();
  window = windows.find((w) => w.url().includes('localhost')) || windows[0];
  await window.waitForLoadState('domcontentloaded', { timeout: 30000 });
  await waitForAppReady(window);
}

async function navigateToAccessions() {
  await window.click('text=Accessions');
  await expect(
    window.getByRole('heading', { name: 'Accessions', exact: true })
  ).toBeVisible();
}

test.beforeEach(async () => {
  // A minimal ~/.bloom/.env, so the app doesn't open Machine Config.
  createTestBloomConfig();
  if (fs.existsSync(TEST_DB_PATH)) {
    fs.unlinkSync(TEST_DB_PATH);
  }
  resetTestDatabase(TEST_DB_PATH, 'migrations');
  prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } });
  await launchElectronApp();
});

test.afterEach(async () => {
  await closeElectronApp(electronApp);
  if (prisma) {
    await prisma.$disconnect();
  }
  if (fs.existsSync(TEST_DB_PATH)) {
    fs.unlinkSync(TEST_DB_PATH);
  }
  // Restores the original ~/.bloom/.env, if there was one.
  cleanupTestBloomConfig();
});

test.describe('Upload Preview Pages', () => {
  test('should show a large file 100 rows at a time', async () => {
    await navigateToAccessions();

    const fileInput = window.locator('input[type="file"]');
    await fileInput.setInputFiles(LARGE_BATCH_FILE);

    // Wait for parsing
    await expect(
      window.locator('[data-testid="plant-id-selector"]')
    ).toBeVisible({ timeout: 5000 });

    // Page 1 of 3 (large-batch has 250 rows)
    const previewTable = window.locator('[data-testid="preview-table"]');
    await expect(previewTable).toBeVisible();
    await expect(window.getByText('PLANT-0001')).toBeVisible();
    await expect(previewTable.getByText('PLANT-0100')).toBeAttached();
    await expect(previewTable.getByText('PLANT-0101')).toHaveCount(0);
    await expect(window.getByTestId('preview-range')).toHaveText(
      'Rows 1–100 of 250'
    );

    await window
      .getByTestId('preview-pager')
      .getByRole('button', { name: 'Page 3' })
      .click();
    await expect(previewTable.getByText('PLANT-0250')).toBeAttached();
  });

  /** Writes a sheet to a new temp folder and opens it with Barcode and Line chosen. */
  async function openSheet(name: string, rows: (string | number)[][]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-upload-pages-'));
    const file = path.join(dir, name);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
    XLSX.writeFile(wb, file);

    await navigateToAccessions();
    await window.locator('input[type="file"]').setInputFiles(file);
    await window
      .locator('[data-testid="plant-id-selector"]')
      .selectOption('Barcode');
    await window
      .locator('[data-testid="accession-selector"]')
      .selectOption('Line');
  }

  test('should reach a problem on page 3 through its link, fix it there, and upload', async () => {
    const rows: string[][] = [['Barcode', 'Line']];
    for (let n = 2; n <= 251; n++) rows.push([`P-${n}`, 'Col-0']);
    rows[230 - 1] = ['P-4', 'Ler']; // spreadsheet row 230 repeats row 4
    await openSheet('Pages.xlsx', rows);

    const problems = window.locator('[data-testid="upload-problems"]');
    await expect(problems).toContainText(
      'Rows 4 and 230: duplicate barcode "P-4".'
    );
    const pager = window.getByTestId('preview-pager');
    await expect(
      pager.getByRole('button', { name: 'Page 3, 1 row with problems' })
    ).toBeVisible();
    const upload = window.locator('[data-testid="upload-button"]');
    await expect(upload).toBeDisabled();

    await problems.getByRole('button', { name: 'Row 230' }).click();
    await expect(window.getByTestId('preview-range')).toHaveText(
      'Rows 201–250 of 250'
    );
    await expect(window.getByTestId('preview-row-230')).toHaveAttribute(
      'data-highlighted',
      'true'
    );

    await window.locator('[data-testid="cell-230-barcode"]').click();
    const input = window.getByRole('textbox', {
      name: 'Row 230 plant barcode',
    });
    await input.fill('P-230');
    await input.press('Enter');
    await expect(problems).toHaveCount(0);

    await upload.click();
    await expect(window.getByText(/done.*upload/i)).toBeVisible({
      timeout: 10000,
    });
    expect(await prisma.plantAccessionMappings.count()).toBe(250);
    expect(
      await prisma.plantAccessionMappings.count({
        where: { plant_barcode: 'P-230', accession_name: 'Ler' },
      })
    ).toBe(1);
  });

  test('should refuse blank rows until they are deleted, then upload the rest', async () => {
    await openSheet('Blanks.xlsx', [
      ['Barcode', 'Line'],
      ['P-2', 'Col-0'],
      ['', ''],
      ['P-4', 'Ler'],
      ['', ''],
      ['P-6', 'Col-0'],
    ]);

    const problems = window.locator('[data-testid="upload-problems"]');
    await expect(problems).toContainText('Rows 3 and 5: blank rows.');
    const upload = window.locator('[data-testid="upload-button"]');
    await expect(upload).toBeDisabled();

    await problems.getByRole('button', { name: 'Delete blank rows' }).click();
    await expect(problems).toHaveCount(0);
    await expect(window.getByTestId('preview-row-4')).toBeVisible();

    await upload.click();
    await expect(window.getByText(/done.*upload/i)).toBeVisible({
      timeout: 10000,
    });
    const saved = await prisma.plantAccessionMappings.findMany({
      orderBy: { plant_barcode: 'asc' },
    });
    expect(saved.map((m) => m.plant_barcode)).toEqual(['P-2', 'P-4', 'P-6']);
  });
});
