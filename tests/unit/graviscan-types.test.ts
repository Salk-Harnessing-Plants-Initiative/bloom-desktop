import { describe, it, expect } from 'vitest';
import {
  MIN_SCAN_INTERVAL_MINUTES,
  PLATE_INDICES,
  GRAVISCAN_RESOLUTIONS,
  isValidResolution,
  DEFAULT_SCANNER_SLOTS,
  MAX_SCANNER_SLOTS,
  createPlateAssignments,
  getPlateLabel,
  formatPlateIndex,
  generateScannerSlotName,
  generateScannerSlots,
  createEmptyScannerAssignment,
} from '../../src/types/graviscan';
import type { PlateConfig, ScannerConfig } from '../../src/types/graviscan';
import type { ScanCoordinatorLike } from '../../src/main/graviscan/session-handlers';

describe('GraviScan TypeScript Types', () => {
  describe('constants', () => {
    it('MIN_SCAN_INTERVAL_MINUTES is 3', () => {
      expect(MIN_SCAN_INTERVAL_MINUTES).toBe(3);
    });

    it('PLATE_INDICES has correct 2grid mapping', () => {
      expect(PLATE_INDICES['2grid']).toEqual(['00', '01']);
      expect(PLATE_INDICES['2grid']).toHaveLength(2);
    });

    it('PLATE_INDICES has correct 4grid mapping', () => {
      expect(PLATE_INDICES['4grid']).toEqual(['00', '01', '10', '11']);
      expect(PLATE_INDICES['4grid']).toHaveLength(4);
    });

    it('GRAVISCAN_RESOLUTIONS has 6 entries', () => {
      expect(GRAVISCAN_RESOLUTIONS).toHaveLength(6);
      expect(GRAVISCAN_RESOLUTIONS).toEqual([200, 400, 600, 800, 1200, 1600]);
    });

    it('DEFAULT_SCANNER_SLOTS is 1', () => {
      expect(DEFAULT_SCANNER_SLOTS).toBe(1);
    });

    it('MAX_SCANNER_SLOTS is 10', () => {
      expect(MAX_SCANNER_SLOTS).toBe(10);
    });
  });

  describe('isValidResolution', () => {
    it('returns true for each validated resolution', () => {
      for (const value of [200, 400, 600, 800, 1200, 1600]) {
        expect(isValidResolution(value)).toBe(true);
      }
    });

    it('returns false for legacy out-of-range values', () => {
      expect(isValidResolution(3200)).toBe(false);
      expect(isValidResolution(6400)).toBe(false);
    });

    it('returns false for zero and non-member values', () => {
      expect(isValidResolution(0)).toBe(false);
      expect(isValidResolution(1201)).toBe(false);
    });
  });

  describe('createPlateAssignments', () => {
    it('returns 2 assignments for 2grid with correct defaults', () => {
      const assignments = createPlateAssignments('2grid');
      expect(assignments).toHaveLength(2);
      for (const a of assignments) {
        expect(a.selected).toBe(true);
        expect(a.plantBarcode).toBeNull();
        expect(a.transplantDate).toBeNull();
        expect(a.customNote).toBeNull();
      }
      expect(assignments[0].plateIndex).toBe('00');
      expect(assignments[1].plateIndex).toBe('01');
    });

    it('returns 4 assignments for 4grid with correct defaults', () => {
      const assignments = createPlateAssignments('4grid');
      expect(assignments).toHaveLength(4);
      for (const a of assignments) {
        expect(a.selected).toBe(true);
        expect(a.plantBarcode).toBeNull();
        expect(a.transplantDate).toBeNull();
        expect(a.customNote).toBeNull();
      }
      expect(assignments.map((a) => a.plateIndex)).toEqual([
        '00',
        '01',
        '10',
        '11',
      ]);
    });
  });

  describe('getPlateLabel', () => {
    it('returns correct labels for all plate indices', () => {
      expect(getPlateLabel('00')).toBe('A(00)');
      expect(getPlateLabel('01')).toBe('B(01)');
      expect(getPlateLabel('10')).toBe('C(10)');
      expect(getPlateLabel('11')).toBe('D(11)');
    });

    it('returns the index itself for unknown indices', () => {
      expect(getPlateLabel('99')).toBe('99');
    });
  });

  describe('formatPlateIndex', () => {
    it('returns correct labels for all plate indices', () => {
      expect(formatPlateIndex('00')).toBe('A(00)');
      expect(formatPlateIndex('01')).toBe('B(01)');
      expect(formatPlateIndex('10')).toBe('C(10)');
      expect(formatPlateIndex('11')).toBe('D(11)');
    });

    it('returns the index itself for unknown indices', () => {
      expect(formatPlateIndex('99')).toBe('99');
    });
  });

  describe('generateScannerSlotName', () => {
    it('returns 1-indexed slot name', () => {
      expect(generateScannerSlotName(0)).toBe('Scanner 1');
      expect(generateScannerSlotName(1)).toBe('Scanner 2');
      expect(generateScannerSlotName(9)).toBe('Scanner 10');
    });
  });

  describe('generateScannerSlots', () => {
    it('returns correct slot names', () => {
      expect(generateScannerSlots(3)).toEqual([
        'Scanner 1',
        'Scanner 2',
        'Scanner 3',
      ]);
    });

    it('returns DEFAULT_SCANNER_SLOTS count when called without argument', () => {
      const slots = generateScannerSlots();
      expect(slots).toHaveLength(DEFAULT_SCANNER_SLOTS);
      expect(slots[0]).toBe('Scanner 1');
    });
  });

  describe('createEmptyScannerAssignment', () => {
    it('returns correct defaults for index 0', () => {
      const assignment = createEmptyScannerAssignment(0);
      expect(assignment.slot).toBe('Scanner 1');
      expect(assignment.scannerId).toBeNull();
      expect(assignment.usbPort).toBeNull();
      expect(assignment.gridMode).toBe('2grid');
    });

    it('returns correct slot name for index 2', () => {
      const assignment = createEmptyScannerAssignment(2);
      expect(assignment.slot).toBe('Scanner 3');
    });
  });

  describe('PlateConfig shared type', () => {
    it('has expected fields', () => {
      const plate: PlateConfig = {
        plate_index: '00',
        grid_mode: '2grid',
        resolution: 600,
        output_path: '/tmp/scan/plate00.tif',
      };
      expect(plate.plate_index).toBe('00');
      expect(plate.grid_mode).toBe('2grid');
      expect(plate.resolution).toBe(600);
      expect(plate.output_path).toBe('/tmp/scan/plate00.tif');
    });
  });

  describe('ScannerConfig shared type', () => {
    it('has expected fields with PlateConfig array', () => {
      const config: ScannerConfig = {
        scannerId: 'scanner-1',
        saneName: 'epkowa:interpreter:001:002',
        plates: [
          {
            plate_index: '00',
            grid_mode: '2grid',
            resolution: 600,
            output_path: '/tmp/scan/plate00.tif',
          },
        ],
      };
      expect(config.scannerId).toBe('scanner-1');
      expect(config.saneName).toBe('epkowa:interpreter:001:002');
      expect(config.plates).toHaveLength(1);
      expect(config.plates[0].plate_index).toBe('00');
    });

    it('accepts an optional main-process-only resolveSaneName', async () => {
      // Function-valued, so it must never cross the preload boundary —
      // structured clone would throw at runtime. It is safe because the
      // renderer payload is a separate hand-synced `GraviStartScanParams`
      // (`electron.d.ts`) and every `ScannerConfig` is constructed inside
      // the main process. Nothing but convention protects this: `preload.ts`
      // types `startScan`'s params loosely enough that TypeScript would not
      // catch a mistake, so it would surface as a runtime clone error.
      const config: ScannerConfig = {
        scannerId: 'scanner-1',
        saneName: 'epkowa:interpreter:001:002',
        plates: [],
        resolveSaneName: async () => 'epkowa:interpreter:001:008',
      };

      expect(typeof config.resolveSaneName).toBe('function');
      await expect(config.resolveSaneName!()).resolves.toBe(
        'epkowa:interpreter:001:008'
      );
      // Not serialisable — the invariant the doc comment states.
      expect(
        JSON.parse(JSON.stringify(config)).resolveSaneName
      ).toBeUndefined();
    });

    it('allows a synchronous resolveSaneName as well as an async one', () => {
      const config: ScannerConfig = {
        scannerId: 'scanner-1',
        saneName: 'epkowa:interpreter:001:002',
        plates: [],
        resolveSaneName: () => 'epkowa:interpreter:001:008',
      };

      expect(config.resolveSaneName!()).toBe('epkowa:interpreter:001:008');
    });
  });

  describe('ScanCoordinatorLike references shared types', () => {
    it('can construct a conforming mock with shared types', () => {
      // Verifies that ScanCoordinatorLike, ScannerConfig, and PlateConfig
      // are importable and compatible. The `implements` clause on
      // ScanCoordinator enforces this at tsc compile time for src/.
      /* eslint-disable @typescript-eslint/no-unused-vars */
      const mockCoordinator: ScanCoordinatorLike = {
        isScanning: false,
        initialize: async (_scanners: ScannerConfig[]) => {},
        startNewSession: () => {},
        scanOnce: async (_plates: Map<string, PlateConfig[]>) => {},
        scanInterval: async (
          _plates: Map<string, PlateConfig[]>,
          _interval: number,
          _duration: number
        ) => {},
        cancelAll: () => {},
        shutdown: async () => {},
        on: function () {
          return this;
        } as ScanCoordinatorLike['on'],
        hasWorker: (_scannerId: string) => false,
        addScanner: async (_config: ScannerConfig) => {},
        stopScanner: async (_scannerId: string) => {},
      };
      /* eslint-enable @typescript-eslint/no-unused-vars */
      expect(mockCoordinator.isScanning).toBe(false);
    });
  });
});
