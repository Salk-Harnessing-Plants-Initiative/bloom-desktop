/**
 * E2E Test: GraviScan IPC Round-Trip
 *
 * Tests the complete renderer → preload → IPC → main → handler path
 * for GraviScan operations. Launches the app in graviscan mode with
 * mock scanners (GRAVISCAN_MOCK=true).
 *
 * PREREQUISITES:
 * 1. Start Electron Forge dev server: `npm run start` (keep running)
 * 2. Run E2E tests: `npx playwright test tests/e2e/graviscan-ipc.e2e.ts`
 *
 * The IPC and verifyPlates tests share one app, launched once (see
 * helpers/shared-app.ts). The Configure Scanner page tests remove scanners
 * and reset USB connections, which change main-process scanner state that
 * a page reload and an emptied database don't undo, so each of them still
 * launches its own app, on its own database file.
 */

import { test, expect, Page } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { PrismaClient } from '@prisma/client';
import type { ElectronAPI } from '../../src/types/electron';
import {
  closeSharedApp,
  launchSharedApp,
  resetSharedApp,
  SharedApp,
} from './helpers/shared-app';

interface WindowWithElectron extends Window {
  electron: ElectronAPI;
}

let app: SharedApp | undefined;
let window: Page;
let prisma: PrismaClient;

// Test database for the shared app (separate from other E2E tests)
const TEST_DB_PATH = path.join(__dirname, 'graviscan-ipc-test.db');

// Test database for the Configure Scanner tests' own launches, so they never
// share a file with the shared app
const CONFIGURE_DB_PATH = path.join(
  __dirname,
  'graviscan-ipc-configure-test.db'
);

/** The app runs with mock scanners in these tests. */
const GRAVISCAN_ENV = { GRAVISCAN_MOCK: 'true' };

// Bloom config paths
const BLOOM_DIR = path.join(os.homedir(), '.bloom');
const ENV_PATH = path.join(BLOOM_DIR, '.env');
let originalEnvContent: string | null = null;

/**
 * Create a graviscan-specific ~/.bloom/.env for E2E testing.
 *
 * Sets SCANNER_MODE=graviscan instead of cylinderscan so the app
 * initializes GraviScan handlers and exposes the gravi IPC namespace.
 */
function createGraviScanTestConfig(): void {
  if (!fs.existsSync(BLOOM_DIR)) {
    fs.mkdirSync(BLOOM_DIR, { recursive: true });
  }
  if (fs.existsSync(ENV_PATH)) {
    originalEnvContent = fs.readFileSync(ENV_PATH, 'utf-8');
  }
  const envContent = `# GraviScan E2E Test Configuration
SCANNER_MODE=graviscan
SCANNER_NAME=TestGraviScanner
CAMERA_IP_ADDRESS=mock
SCANS_DIR=${path.join(BLOOM_DIR, 'e2e-test-scans')}
BLOOM_API_URL=https://api.bloom.salk.edu/proxy
BLOOM_SCANNER_USERNAME=
BLOOM_SCANNER_PASSWORD=
BLOOM_ANON_KEY=
`;
  fs.writeFileSync(ENV_PATH, envContent, 'utf-8');
}

/**
 * Restore the original ~/.bloom/.env or remove the test one.
 */
function cleanupGraviScanTestConfig(): void {
  if (originalEnvContent !== null) {
    fs.writeFileSync(ENV_PATH, originalEnvContent, 'utf-8');
    originalEnvContent = null;
  } else if (fs.existsSync(ENV_PATH)) {
    fs.unlinkSync(ENV_PATH);
  }
}

/**
 * Write the GraviScan ~/.bloom/.env once for the whole file, before any
 * launch, and restore the original after the last test.
 */
test.beforeAll(() => {
  createGraviScanTestConfig();
});

test.afterAll(() => {
  cleanupGraviScanTestConfig();
});

test.describe('GraviScan IPC (shared app)', () => {
  /**
   * Launch the app once for these tests, in GraviScan mock mode. They only call
   * IPC handlers that read (mock detection builds its list from the database
   * each time) and seed the database; none starts a scanner subprocess.
   */
  test.beforeAll(async () => {
    app = await launchSharedApp({ dbPath: TEST_DB_PATH, env: GRAVISCAN_ENV });
    ({ window, prisma } = app);
  });

  /**
   * Before each test: empty the database, clear the session, reload the page.
   */
  test.beforeEach(async () => {
    if (!app) throw new Error('The app failed to launch in beforeAll');
    await resetSharedApp(app);
  });

  /**
   * After these tests: close the app and delete the test database, before
   * the Configure Scanner tests launch their own.
   */
  test.afterAll(async () => {
    await closeSharedApp(app);
    app = undefined;
  });

  test.describe('GraviScan IPC Round-Trip', () => {
    test('gravi namespace exists on window.electron', async () => {
      const hasGravi = await window.evaluate(() => {
        return (
          typeof (window as unknown as WindowWithElectron).electron.gravi ===
          'object'
        );
      });
      expect(hasGravi).toBe(true);
    });

    test('detectScanners returns mock scanner data', async () => {
      const result = await window.evaluate(() => {
        return (
          window as unknown as WindowWithElectron
        ).electron.gravi.detectScanners();
      });

      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
      // GRAVISCAN_MOCK=true should return mock scanners
      // Field is `scanners` (not `detectedScanners`) per scanner-handlers.ts
      expect(Array.isArray(result.data.scanners)).toBe(true);
      expect(result.data.scanners.length).toBeGreaterThan(0);
    });

    test('getPlatformInfo returns platform data', async () => {
      const result = await window.evaluate(() => {
        return (
          window as unknown as WindowWithElectron
        ).electron.gravi.getPlatformInfo();
      });

      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
      // Fields per scanner-handlers.ts: supported, backend, mock_enabled
      expect(result.data.backend).toBeDefined();
      expect(typeof result.data.supported).toBe('boolean');
    });

    test('getConfig returns null or config object', async () => {
      const result = await window.evaluate(() => {
        return (
          window as unknown as WindowWithElectron
        ).electron.gravi.getConfig();
      });

      expect(result.success).toBe(true);
      // Config may be null (no config saved yet) or an object
    });

    test('getOutputDir returns a path', async () => {
      const result = await window.evaluate(() => {
        return (
          window as unknown as WindowWithElectron
        ).electron.gravi.getOutputDir();
      });

      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
      expect(result.data.path).toBeDefined();
      expect(typeof result.data.path).toBe('string');
    });

    test('getScannerStatus returns scanner list shape', async () => {
      const result = await window.evaluate(() => {
        return (
          window as unknown as WindowWithElectron
        ).electron.gravi.getScannerStatus();
      });

      // getScannerStatus returns its shape directly ({success, scanners}),
      // not wrapped via wrapHandler's {success, data} envelope.
      expect(result.success).toBe(true);
      expect(Array.isArray(result.scanners)).toBe(true);
    });

    test('getScanStatus returns inactive when no scan active', async () => {
      const result = await window.evaluate(() => {
        return (
          window as unknown as WindowWithElectron
        ).electron.gravi.getScanStatus();
      });

      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
      expect(result.data.isActive).toBe(false);
    });

    test('event listener returns cleanup function (task 12.6 — retargeted from onScanEvent)', async () => {
      const result = await window.evaluate(() => {
        const cleanup = (
          window as unknown as WindowWithElectron
        ).electron.gravi.onScanStarted(() => {});
        const isFunction = typeof cleanup === 'function';
        cleanup(); // Clean up the listener
        return isFunction;
      });

      expect(result).toBe(true);
    });

    test('validateConfig returns validation result', async () => {
      const result = await window.evaluate(() => {
        return (
          window as unknown as WindowWithElectron
        ).electron.gravi.validateConfig();
      });

      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
    });
  });

  /**
   * verifyPlates + its progress events (Tier 4, issue #162 wave-scoping).
   *
   * These tests exercise the real renderer -> preload -> IPC -> handler path
   * added by this tier, but deliberately stay within scenarios that don't
   * require successful QR decoding (a real image with an embedded, decodable
   * QR code) — GRAVISCAN_MOCK only mocks scanner hardware detection, not the
   * Python QR-decode subprocess, and generating a real QR-code fixture image
   * is a separate concern already covered by verify-plates.test.ts's
   * extensive mocked-Prisma suite and qr-reader's own tests. What this file
   * verifies instead: the preload bridge and waveNumber threading actually
   * reach the real handler end-to-end, including the wave-with-no-linked-
   * metadata path (which short-circuits to `lookup_failed` before any QR
   * decode is attempted, per verify-plates.ts).
   */
  test.describe('GraviScan verifyPlates (Tier 4)', () => {
    test('verifyPlates is exposed and round-trips an empty plates array', async () => {
      const result = await window.evaluate(() => {
        return (
          window as unknown as WindowWithElectron
        ).electron.gravi.verifyPlates([], 'exp-1');
      });

      expect(result.success).toBe(true);
      expect(result.results).toEqual([]);
      expect(result.swaps).toEqual([]);
    });

    test('a waveNumber with no linked GraviExperimentWaveMetadata classifies every plate lookup_failed', async () => {
      const experiment = await prisma.experiment.create({
        data: {
          name: 'E2E Verify Experiment',
          species: 'Amaranthus',
          experiment_type: 'graviscan',
        },
      });

      const result = await window.evaluate(
        ({ experimentId }) => {
          return (
            window as unknown as WindowWithElectron
          ).electron.gravi.verifyPlates(
            [
              {
                scannerId: 's1',
                plateIndex: '00',
                imagePath: '/nonexistent.tif',
                assignedPlateId: 'Plate_13',
              },
            ],
            experimentId,
            7
          );
        },
        { experimentId: experiment.id }
      );

      expect(result.success).toBe(true);
      expect(result.results).toHaveLength(1);
      expect(result.results[0].status).toBe('lookup_failed');
    });

    test('rejects an invalid waveNumber through the real IPC bridge', async () => {
      const result = await window.evaluate(() => {
        return (
          window as unknown as WindowWithElectron
        ).electron.gravi.verifyPlates([], 'exp-1', -1);
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/waveNumber/);
    });

    test('onVerifyStarted/onVerifyResult/onVerifyComplete each return a cleanup function', async () => {
      const result = await window.evaluate(() => {
        const electron = (window as unknown as WindowWithElectron).electron;
        const cleanups = [
          electron.gravi.onVerifyStarted(() => {}),
          electron.gravi.onVerifyResult(() => {}),
          electron.gravi.onVerifyComplete(() => {}),
        ];
        const allFunctions = cleanups.every((c) => typeof c === 'function');
        cleanups.forEach((c) => c());
        return allFunctions;
      });

      expect(result).toBe(true);
    });
  });
});

test.describe('Configure Scanner page', () => {
  /**
   * Each test here launches its own app: Remove and Reset All USB
   * Connections change the main process's scanner state, and the reset
   * starts scanner subprocesses.
   */
  test.beforeEach(async () => {
    app = await launchSharedApp({
      dbPath: CONFIGURE_DB_PATH,
      env: GRAVISCAN_ENV,
    });
    ({ window, prisma } = app);
  });

  test.afterEach(async () => {
    await closeSharedApp(app);
    app = undefined;
  });

  test('renders, detects mock scanners, and lists the validated resolution options', async () => {
    await window.click('text=Configure Scanner');
    await window.waitForSelector('h1:has-text("Configure Scanner")');

    await window.click('button:has-text("Detect Scanners")');
    await window.waitForSelector('table tbody tr');
    const rowCount = await window.locator('table tbody tr').count();
    expect(rowCount).toBeGreaterThan(0);

    const resolutionOptions = await window
      .locator('#graviscan-resolution option')
      .allTextContents();
    expect(resolutionOptions.map((o) => o.trim().split(' ')[0])).toEqual([
      '200',
      '400',
      '600',
      '800',
      '1200',
      '1600',
    ]);
  });

  test('Remove hides a scanner row after the next status refresh', async () => {
    await window.click('text=Configure Scanner');
    await window.waitForSelector('h1:has-text("Configure Scanner")');

    await window.click('button:has-text("Detect Scanners")');
    await window.waitForSelector('table tbody tr');
    const before = await window.locator('table tbody tr').count();
    expect(before).toBeGreaterThan(0);

    await window.click('table tbody tr:first-child button:has-text("Remove")');
    await expect
      .poll(async () => window.locator('table tbody tr').count())
      .toBeLessThan(before);
  });

  test('Reset All USB Connections marks rows starting, then settles back to a populated list', async () => {
    // resetUsb() has real, intentional hardware-safety delays: a 5s USB
    // bus-release wait plus a 5s stagger between each of the 2 mock
    // scanners' re-initialization (USB_RELEASE_WAIT_MS/USB_STAGGER_DELAY_MS
    // in scanner-handlers.ts/scan-coordinator.ts), plus per-subprocess
    // startup time. A short poll timeout here is a test-timing bug, not a
    // reason to shorten the app's deliberate reset delays.
    test.setTimeout(90000);

    await window.click('text=Configure Scanner');
    await window.waitForSelector('h1:has-text("Configure Scanner")');

    await window.click('button:has-text("Detect Scanners")');
    await window.waitForSelector('table tbody tr');

    await window.click('button:has-text("Reset All USB Connections")');
    await window.waitForSelector('table tbody tr:has-text("starting")');

    await expect
      .poll(
        async () => window.locator('table tbody tr:has-text("ready")').count(),
        { timeout: 45000 }
      )
      .toBeGreaterThan(0);
  });
});
