// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Complete-replacement factory: every export `scanner-handlers.ts` reaches
// through this module must appear here or the file fails at import.
// `buildSaneName` moves into `lsusb-detection.ts` (it was duplicated with an
// identical body), and gets a REAL implementation rather than a `vi.fn()`
// because this file asserts its output below.
vi.mock('../../../src/main/lsusb-detection', () => ({
  detectEpsonScannersAsync: vi.fn(),
  buildSaneName: (bus: number, device: number) =>
    `epkowa:interpreter:${String(bus).padStart(3, '0')}:${String(device).padStart(3, '0')}`,
}));

import { detectEpsonScannersAsync } from '../../../src/main/lsusb-detection';
import {
  detectScanners,
  matchDetectedToDb,
  saveScannersToDB,
  getConfig,
  saveConfig,
  getPlatformInfo,
  validateConfig,
  runStartupScannerValidation,
  getSessionValidationState,
  resetSessionValidation,
  buildSaneName,
} from '../../../src/main/graviscan/scanner-handlers';
import type { DetectedScanner } from '../../../src/types/graviscan';

// Detection is async only: a blocking `lsusb` froze the app (#509).
const mockDetect = vi.mocked(detectEpsonScannersAsync);

function createMockDb() {
  return {
    graviScanner: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      // Returns a row rather than `undefined`: upsertScannerRow reads
      // `created.id`, so a bare vi.fn() turns any create-path test into an
      // opaque TypeError swallowed by saveScannersToDB's try/catch.
      create: vi.fn(async ({ data }: any) => ({ id: 'created-1', ...data })),
      update: vi.fn(),
    },
    graviConfig: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      update: vi.fn(),
    },
  } as any;
}

const MOCK_SCANNER: DetectedScanner = {
  name: 'Perfection V600 Photo',
  scanner_id: 'scanner-1',
  usb_bus: 1,
  usb_device: 2,
  usb_port: '1-2',
  is_available: true,
  vendor_id: '04b8',
  product_id: '013a',
  sane_name: 'epkowa:interpreter:001:002',
};

describe('scanner-handlers', () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    vi.stubEnv('GRAVISCAN_MOCK', '');
    mockDetect.mockReset();
    resetSessionValidation();
  });

  describe('detectScanners', () => {
    it('should return detected scanners from lsusb', async () => {
      mockDetect.mockResolvedValue({
        success: true,
        scanners: [MOCK_SCANNER],
        count: 1,
      });

      const result = await detectScanners(db);

      expect(result.success).toBe(true);
      expect(result.scanners).toHaveLength(1);
      expect(result.scanners[0].vendor_id).toBe('04b8');
    });

    it('should return mock scanners when GRAVISCAN_MOCK is true', async () => {
      vi.stubEnv('GRAVISCAN_MOCK', 'true');
      db.graviScanner.findMany.mockResolvedValue([
        {
          id: 'db-1',
          name: 'Scanner 1',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 1,
          usb_port: '1-1',
          enabled: true,
        },
      ]);

      const result = await detectScanners(db);

      expect(result.success).toBe(true);
      expect(result.mock).toBe(true);
      expect(mockDetect).not.toHaveBeenCalled();
    });

    it('should return error when database throws', async () => {
      db.graviScanner.findMany.mockRejectedValue(
        new Error('DB connection lost')
      );

      const result = await detectScanners(db);

      expect(result.success).toBe(false);
      expect(result.error).toContain('DB connection lost');
    });

    it('should propagate detection failure', async () => {
      mockDetect.mockResolvedValue({
        success: false,
        error: 'lsusb not found',
        scanners: [],
        count: 0,
      });

      const result = await detectScanners(db);

      expect(result.success).toBe(false);
      expect(result.error).toBe('lsusb not found');
    });
  });

  describe('saveScannersToDB', () => {
    // Review round 5 (post-implementation review, IMPORTANT): the catch-all
    // error path omitted `refused`, so a caller that reads `result.refused`
    // unconditionally (as ConfigureScanner.tsx now does) would throw on the
    // error branch instead of falling through to the `error` message.
    it('includes an empty refused array on the catch-all error path', async () => {
      db.graviScanner.findMany.mockRejectedValue(
        new Error('DB connection lost')
      );

      const result = await saveScannersToDB(db, [
        {
          name: 'Perfection V600 Photo',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 2,
          usb_port: '1-2',
        },
      ]);

      expect(result.success).toBe(false);
      expect(result.refused).toEqual([]);
    });

    it('should create new scanner records', async () => {
      db.graviScanner.findFirst.mockResolvedValue(null);
      db.graviScanner.create.mockResolvedValue({
        id: 'new-1',
        name: 'Scanner 1',
        vendor_id: '04b8',
        product_id: '013a',
        usb_bus: 1,
        usb_device: 2,
        usb_port: '1-2',
        enabled: true,
      });

      const result = await saveScannersToDB(db, [
        {
          name: 'Scanner 1',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 2,
          usb_port: '1-2',
        },
      ]);

      expect(result.success).toBe(true);
      expect(result.scanners).toHaveLength(1);
      expect(db.graviScanner.create).toHaveBeenCalled();
    });

    it('should update a portless existing scanner matched by USB bus+device', async () => {
      // Re-fixtured: under the identity-matching precedence, the address tier
      // is reachable only when BOTH the payload port and the row's port are
      // unusable. The previous fixture passed a usable `usb_port: '1-2'`, so
      // it never exercised the address tier its title names — it matched by
      // port. Keeping the title honest means giving both sides no usable port.
      db.graviScanner.findMany.mockImplementation(async ({ where }: any) => {
        if (where?.usb_bus === 1 && where?.usb_device === 2 && where?.OR) {
          return [
            {
              id: 'existing-1',
              name: 'Old Name',
              usb_bus: 1,
              usb_device: 2,
              usb_port: null,
              display_name: null,
            },
          ];
        }
        return [];
      });
      db.graviScanner.update.mockResolvedValue({
        id: 'existing-1',
        name: 'Scanner 1',
        vendor_id: '04b8',
        product_id: '013a',
        usb_bus: 1,
        usb_device: 2,
        usb_port: null,
        enabled: true,
      });

      const result = await saveScannersToDB(db, [
        {
          name: 'Scanner 1',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 2,
          usb_port: '',
        },
      ]);

      expect(result.success).toBe(true);
      expect(result.scanners[0].id).toBe('existing-1');
    });

    it('should update existing scanner matched by USB port', async () => {
      // Lookups go through `findMany`, not `findFirst`, so that a second
      // candidate on the same port is detectable and can be refused.
      db.graviScanner.findMany.mockImplementation(async ({ where }: any) => {
        if (where?.usb_port === '1-2') {
          return [
            {
              id: 'existing-1',
              name: 'Old Name',
              usb_port: '1-2',
              display_name: null,
            },
          ];
        }
        return [];
      });
      db.graviScanner.update.mockResolvedValue({
        id: 'existing-1',
        name: 'Scanner 1',
        vendor_id: '04b8',
        product_id: '013a',
        usb_bus: 1,
        usb_device: 2,
        usb_port: '1-2',
        enabled: true,
      });

      const result = await saveScannersToDB(db, [
        {
          name: 'Scanner 1',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 2,
          usb_port: '1-2',
        },
      ]);

      expect(result.success).toBe(true);
      expect(result.scanners[0].id).toBe('existing-1');
      expect(result.scanners[0].name).toBe('Scanner 1');
    });

    it('disables (not deletes) previously-enabled rows whose usb_port is no longer in the payload (#230)', async () => {
      // One row matches the incoming payload (usb_port '1-2'); a second,
      // previously-enabled row ('1-9') is no longer in the detection set
      // and should be disabled, not deleted.
      db.graviScanner.findFirst.mockImplementation(async ({ where }: any) => {
        if (where?.usb_port === '1-2') {
          return {
            id: 'existing-1',
            name: 'Old Name',
            usb_port: '1-2',
            display_name: null,
          };
        }
        return null;
      });
      db.graviScanner.update.mockResolvedValue({
        id: 'existing-1',
        name: 'Scanner 1',
        vendor_id: '04b8',
        product_id: '013a',
        usb_bus: 1,
        usb_device: 2,
        usb_port: '1-2',
        enabled: true,
      });
      db.graviScanner.findMany.mockResolvedValue([
        {
          id: 'existing-1',
          usb_port: '1-2',
          enabled: true,
        },
        {
          id: 'stale-1',
          usb_port: '1-9',
          enabled: true,
        },
      ]);

      const result = await saveScannersToDB(db, [
        {
          name: 'Scanner 1',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 2,
          usb_port: '1-2',
        },
      ]);

      expect(result.success).toBe(true);
      expect(result.disabled).toEqual(['stale-1']);
      expect(db.graviScanner.update).toHaveBeenCalledWith({
        where: { id: 'stale-1' },
        data: { enabled: false },
      });
    });

    it('does not disable the whole fleet when called with an empty payload (final-review #6)', async () => {
      // Regression guard: an empty scanners array must NOT be treated as
      // "confirmed zero scanners are connected" — that would disable
      // every currently-enabled row via disableStaleScannerRows.
      db.graviScanner.findMany.mockResolvedValue([
        { id: 'a', usb_port: '1-1', enabled: true },
        { id: 'b', usb_port: '1-2', enabled: true },
      ]);

      const result = await saveScannersToDB(db, []);

      expect(result.success).toBe(true);
      expect(result.scanners).toEqual([]);
      expect(result.disabled).toEqual([]);
      expect(db.graviScanner.findMany).not.toHaveBeenCalled();
      expect(db.graviScanner.update).not.toHaveBeenCalled();
    });

    it('does not disable the fleet when no detected scanner has a usable usb_port', async () => {
      // A payload in which EVERY entry reports an empty usb_port is the
      // signature of a failed USB topology query, not of every scanner having
      // been unplugged — detectEpsonScannersAsync reports '' for all of them when
      // `lsusb -t` fails. Disabling on that would take the whole fleet out on
      // evidence that says nothing about whether the scanners are present.
      db.graviScanner.findMany.mockResolvedValue([
        { id: 'a', usb_port: '1-1', enabled: true },
        { id: 'b', usb_port: '1-2', enabled: true },
      ]);

      const result = await saveScannersToDB(db, [
        {
          name: 'Perfection V600 Photo',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 4,
          usb_port: '',
        },
        {
          name: 'Perfection V600 Photo',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 5,
          usb_port: '',
        },
      ]);

      expect(result.success).toBe(true);
      expect(result.disabled).toEqual([]);
      expect(db.graviScanner.update).not.toHaveBeenCalled();
      // Nor may it silently create duplicates for the unidentifiable scanners.
      expect(db.graviScanner.create).not.toHaveBeenCalled();
      expect(result.refused).toHaveLength(2);
    });

    // Review round 5 (post-implementation review, BLOCKING #1): a single
    // payload reporting two DIFFERENT physical devices under the same
    // usb_port (a plausible detection-layer glitch) must not let the second
    // entry's upsert silently corrupt the row the first entry just wrote.
    // upsertScannerRow's own >1-candidate ambiguity check cannot catch this,
    // because by the time the second entry's port lookup runs, the first
    // entry's create has already committed exactly one row for that port —
    // so the loop itself must refuse a port already claimed within this call.
    it('refuses the second of two payload entries claiming the same usb_port, rather than corrupting the row the first one wrote', async () => {
      // A real (if minimal) stateful Prisma stand-in: the shared
      // createMockDb()'s findMany/create are static and would hide this bug
      // entirely, since they never reflect what the previous loop iteration
      // just committed.
      const rows: any[] = [];
      db.graviScanner.findMany.mockImplementation(async ({ where }: any) =>
        rows.filter((r) => !where?.usb_port || r.usb_port === where.usb_port)
      );
      db.graviScanner.create.mockImplementation(async ({ data }: any) => {
        const row = { id: `row-${rows.length + 1}`, enabled: true, ...data };
        rows.push(row);
        return { ...row };
      });
      db.graviScanner.update.mockImplementation(
        async ({ where, data }: any) => {
          const row = rows.find((r) => r.id === where.id);
          Object.assign(row, data);
          return { ...row };
        }
      );

      const result = await saveScannersToDB(db, [
        {
          name: 'Perfection V600 Photo — device A',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 8,
          usb_port: '1-3',
        },
        {
          name: 'Perfection V600 Photo — device B',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 9,
          usb_port: '1-3',
        },
      ]);

      // Exactly one row exists for the port, holding device A's identity —
      // the first claimant. The second entry must be refused, never allowed
      // to update (and thereby overwrite) the row the first entry just wrote.
      expect(rows).toHaveLength(1);
      expect(rows[0].usb_device).toBe(8);
      expect(result.refused).toContain('1-3');
      expect(result.scanners).toHaveLength(1);
      expect(result.scanners[0].usb_device).toBe(8);
    });

    // Review round 6 (re-review after round 5's fixes): mirrors the test
    // above with the payload order reversed, to pin that the winner is
    // purely "whichever entry appears first in this call's array", not an
    // accidental bias toward one device's data — there is no ground truth
    // for which of two same-port entries in one detection pass is "right".
    it('refuses whichever payload entry comes second, symmetric under reversed order', async () => {
      const rows: any[] = [];
      db.graviScanner.findMany.mockImplementation(async ({ where }: any) =>
        rows.filter((r) => !where?.usb_port || r.usb_port === where.usb_port)
      );
      db.graviScanner.create.mockImplementation(async ({ data }: any) => {
        const row = { id: `row-${rows.length + 1}`, enabled: true, ...data };
        rows.push(row);
        return { ...row };
      });
      db.graviScanner.update.mockImplementation(
        async ({ where, data }: any) => {
          const row = rows.find((r) => r.id === where.id);
          Object.assign(row, data);
          return { ...row };
        }
      );

      const result = await saveScannersToDB(db, [
        {
          name: 'Perfection V600 Photo — device B',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 9,
          usb_port: '1-3',
        },
        {
          name: 'Perfection V600 Photo — device A',
          vendor_id: '04b8',
          product_id: '013a',
          usb_bus: 1,
          usb_device: 8,
          usb_port: '1-3',
        },
      ]);

      expect(rows).toHaveLength(1);
      expect(rows[0].usb_device).toBe(9);
      expect(result.refused).toContain('1-3');
      expect(result.scanners).toHaveLength(1);
      expect(result.scanners[0].usb_device).toBe(9);
    });
  });

  describe('getConfig', () => {
    it('should return config from database', async () => {
      db.graviConfig.findFirst.mockResolvedValue({
        id: '1',
        grid_mode: '2grid',
        resolution: 600,
        format: 'tiff',
      });

      const result = await getConfig(db);

      expect(result.success).toBe(true);
      expect(result.config?.grid_mode).toBe('2grid');
    });

    it('should return null when no config exists', async () => {
      db.graviConfig.findFirst.mockResolvedValue(null);

      const result = await getConfig(db);

      expect(result.success).toBe(true);
      expect(result.config).toBeNull();
    });
  });

  describe('saveConfig', () => {
    it('should create config when none exists', async () => {
      db.graviConfig.findFirst.mockResolvedValue(null);
      db.graviConfig.create.mockResolvedValue({
        id: '1',
        grid_mode: '4grid',
        resolution: 1200,
        format: 'tiff',
      });

      const result = await saveConfig(db, {
        grid_mode: '4grid',
        resolution: 1200,
      });

      expect(result.success).toBe(true);
      expect(db.graviConfig.create).toHaveBeenCalled();
    });

    it('should update existing config', async () => {
      db.graviConfig.findFirst.mockResolvedValue({ id: '1' });
      db.graviConfig.update.mockResolvedValue({
        id: '1',
        grid_mode: '2grid',
        resolution: 600,
        format: 'tiff',
      });

      const result = await saveConfig(db, {
        grid_mode: '2grid',
        resolution: 600,
      });

      expect(result.success).toBe(true);
      expect(db.graviConfig.update).toHaveBeenCalled();
    });
  });

  describe('getPlatformInfo', () => {
    const originalPlatform = process.platform;

    afterEach(() => {
      Object.defineProperty(process, 'platform', {
        value: originalPlatform,
        configurable: true,
      });
    });

    it('should return sane backend on linux', async () => {
      Object.defineProperty(process, 'platform', {
        value: 'linux',
        configurable: true,
      });
      const result = await getPlatformInfo();

      expect(result.success).toBe(true);
      expect(result.backend).toBe('sane');
    });

    it('should return unsupported on darwin', async () => {
      Object.defineProperty(process, 'platform', {
        value: 'darwin',
        configurable: true,
      });
      const result = await getPlatformInfo();

      expect(result.supported).toBe(false);
      expect(result.backend).toBe('unsupported');
    });

    it('should return mock platform info when GRAVISCAN_MOCK is true', async () => {
      vi.stubEnv('GRAVISCAN_MOCK', 'true');
      const result = await getPlatformInfo();

      expect(result.success).toBe(true);
      expect(result.supported).toBe(true);
      expect(result.mock_enabled).toBe(true);
    });
  });

  describe('validateConfig', () => {
    it('should return no-config when no saved scanners', async () => {
      db.graviScanner.findMany.mockResolvedValue([]);

      const result = await validateConfig(db);

      expect(result.success).toBe(true);
      expect(result.status).toBe('no-config');
    });

    it('should match saved scanners by USB port', async () => {
      db.graviScanner.findMany.mockResolvedValue([
        {
          id: 's1',
          name: 'Scanner 1',
          usb_port: '1-2',
          vendor_id: '04b8',
          product_id: '013a',
          enabled: true,
        },
      ]);
      mockDetect.mockResolvedValue({
        success: true,
        scanners: [{ ...MOCK_SCANNER, usb_port: '1-2' }],
        count: 1,
      });

      const result = await validateConfig(db);

      expect(result.success).toBe(true);
      expect(result.status).toBe('valid');
      expect(result.matched).toHaveLength(1);
      expect(result.missing).toHaveLength(0);
    });

    it('should report missing scanners', async () => {
      db.graviScanner.findMany.mockResolvedValue([
        {
          id: 's1',
          name: 'Scanner 1',
          usb_port: '1-2',
          vendor_id: '04b8',
          product_id: '013a',
          enabled: true,
        },
      ]);
      mockDetect.mockResolvedValue({ success: true, scanners: [], count: 0 });

      const result = await validateConfig(db);

      expect(result.status).toBe('mismatch');
      expect(result.missing).toHaveLength(1);
    });

    it('disables (not deletes) missing scanners (#230)', async () => {
      db.graviScanner.findMany.mockResolvedValue([
        {
          id: 's1',
          name: 'Scanner 1',
          usb_port: '1-2',
          vendor_id: '04b8',
          product_id: '013a',
          enabled: true,
        },
      ]);
      mockDetect.mockResolvedValue({ success: true, scanners: [], count: 0 });

      const result = await validateConfig(db);

      expect(result.status).toBe('mismatch');
      expect(db.graviScanner.update).toHaveBeenCalledWith({
        where: { id: 's1' },
        data: { enabled: false },
      });
      // No delete call was ever registered on the mock; asserting the
      // update call above is sufficient proof this uses disable-not-delete.
    });

    it('does not call update when there are no missing scanners', async () => {
      db.graviScanner.findMany.mockResolvedValue([
        {
          id: 's1',
          name: 'Scanner 1',
          usb_port: '1-2',
          vendor_id: '04b8',
          product_id: '013a',
          enabled: true,
        },
      ]);
      mockDetect.mockResolvedValue({
        success: true,
        scanners: [{ ...MOCK_SCANNER, usb_port: '1-2' }],
        count: 1,
      });

      const result = await validateConfig(db);

      expect(result.status).toBe('valid');
      expect(db.graviScanner.update).not.toHaveBeenCalled();
    });
  });

  describe('runStartupScannerValidation', () => {
    it('should skip validation when no cached scanners', async () => {
      resetSessionValidation();
      const result = await runStartupScannerValidation(db, []);

      expect(result.isValidated).toBe(false);
      expect(result.isValidating).toBe(false);
    });

    it('should validate cached scanners against detected hardware', async () => {
      db.graviScanner.findMany.mockResolvedValue([
        {
          id: 's1',
          name: 'Scanner 1',
          vendor_id: '04b8',
          product_id: '013a',
          enabled: true,
        },
      ]);
      mockDetect.mockResolvedValue({
        success: true,
        scanners: [{ ...MOCK_SCANNER, scanner_id: 's1' }],
        count: 1,
      });

      resetSessionValidation();
      const result = await runStartupScannerValidation(db, ['s1']);

      expect(result.isValidated).toBe(true);
      expect(result.allScannersAvailable).toBe(true);
    });
  });

  describe('getSessionValidationState / resetSessionValidation', () => {
    it('should return current state and reset', () => {
      resetSessionValidation();
      const state = getSessionValidationState();
      expect(state.isValidating).toBe(false);
      expect(state.isValidated).toBe(false);
      expect(state.detectedScanners).toEqual([]);
    });

    it('should return a copy that does not affect internal state', async () => {
      // Run validation to populate state
      db.graviScanner.findMany.mockResolvedValue([
        {
          id: 's1',
          name: 'Scanner 1',
          vendor_id: '04b8',
          product_id: '013a',
          enabled: true,
        },
      ]);
      mockDetect.mockResolvedValue({
        success: true,
        scanners: [{ ...MOCK_SCANNER, scanner_id: 's1' }],
        count: 1,
      });
      await runStartupScannerValidation(db, ['s1']);

      const state = getSessionValidationState();
      // Mutate the returned copy
      state.detectedScanners.push({ ...MOCK_SCANNER, scanner_id: 'injected' });
      state.cachedScannerIds.push('injected-id');

      // Internal state should be unaffected
      const freshState = getSessionValidationState();
      expect(freshState.detectedScanners).toHaveLength(1);
      expect(freshState.cachedScannerIds).toHaveLength(1);
    });
  });
});

describe('buildSaneName', () => {
  it('zero-pads both usb_bus and usb_device to 3 digits', () => {
    expect(buildSaneName(3, 7)).toBe('epkowa:interpreter:003:007');
  });

  it('zero-pads independently when one value already has 3 digits', () => {
    expect(buildSaneName(123, 45)).toBe('epkowa:interpreter:123:045');
  });
});

// ---------------------------------------------------------------------------
// matchDetectedToDb — identity matching precedence
// ---------------------------------------------------------------------------

/**
 * This is the only join between "whose plate barcodes" and "which physical
 * scanner": its output becomes GraviScan.tsx's saneNames map and from there
 * each worker's --device. A wrong binding applies one scanner's barcodes to
 * another scanner's images.
 */
describe('matchDetectedToDb — identity matching precedence', () => {
  const detected = (
    overrides: Partial<DetectedScanner> = {}
  ): DetectedScanner => ({
    ...MOCK_SCANNER,
    scanner_id: '',
    ...overrides,
  });

  it('binds by port, not by a coincident device number', async () => {
    const list = [detected({ usb_port: '1-4', usb_bus: 1, usb_device: 8 })];
    matchDetectedToDb(list, [
      { id: 'sc-A', name: 'A', usb_port: '1-2.3', usb_bus: 1, usb_device: 8 },
      { id: 'sc-B', name: 'B', usb_port: '1-4', usb_bus: 1, usb_device: 5 },
    ]);

    expect(list[0].scanner_id).toBe('sc-B');
  });

  it('treats a scanner on an unknown port as new rather than claiming a row', async () => {
    const list = [detected({ usb_port: '1-9', usb_bus: 1, usb_device: 8 })];
    matchDetectedToDb(list, [
      { id: 'sc-A', name: 'A', usb_port: '1-2.3', usb_bus: 1, usb_device: 8 },
    ]);

    expect(list[0].scanner_id).toBe('');
  });

  it('never claims a null-port row by device number when it has a usable port', async () => {
    const list = [detected({ usb_port: '1-7', usb_bus: 1, usb_device: 5 })];
    matchDetectedToDb(list, [
      { id: 'sc-A', name: 'A', usb_port: null, usb_bus: 1, usb_device: 5 },
    ]);

    expect(list[0].scanner_id).toBe('');
  });

  it('falls back to the address only when both ports are unusable', async () => {
    const list = [detected({ usb_port: '', usb_bus: 1, usb_device: 4 })];
    matchDetectedToDb(list, [
      { id: 'sc-A', name: 'A', usb_port: '1-2.3', usb_bus: 1, usb_device: 4 },
      { id: 'sc-B', name: 'B', usb_port: null, usb_bus: 1, usb_device: 4 },
    ]);

    expect(list[0].scanner_id).toBe('sc-B');
  });

  it('does not treat two empty-string ports as a match', async () => {
    const list = [detected({ usb_port: '', usb_bus: 9, usb_device: 9 })];
    matchDetectedToDb(list, [
      { id: 'sc-A', name: 'A', usb_port: '', usb_bus: 1, usb_device: 4 },
    ]);

    expect(list[0].scanner_id).toBe('');
  });

  // Review round 5 (post-implementation): matchDetectedToDb is the sole join
  // between "whose plate barcodes" and "which physical scanner" — it must
  // refuse an ambiguous match exactly as upsertScannerRow does, rather than
  // silently binding to the first candidate in array order.
  it('refuses to bind when two rows share the same usable port, rather than picking the first in array order', async () => {
    const list = [detected({ usb_port: '1-4', usb_bus: 1, usb_device: 8 })];
    matchDetectedToDb(list, [
      { id: 'sc-A', name: 'A', usb_port: '1-4', usb_bus: 1, usb_device: 5 },
      { id: 'sc-B', name: 'B', usb_port: '1-4', usb_bus: 1, usb_device: 6 },
    ]);

    expect(list[0].scanner_id).toBe('');
    expect(list[0].name).toBe(MOCK_SCANNER.name);
  });

  it('refuses to bind on the address tier when two portless rows share the same bus+device', async () => {
    const list = [detected({ usb_port: '', usb_bus: 1, usb_device: 4 })];
    matchDetectedToDb(list, [
      { id: 'sc-A', name: 'A', usb_port: null, usb_bus: 1, usb_device: 4 },
      { id: 'sc-B', name: 'B', usb_port: '', usb_bus: 1, usb_device: 4 },
    ]);

    expect(list[0].scanner_id).toBe('');
    expect(list[0].name).toBe(MOCK_SCANNER.name);
  });
});
