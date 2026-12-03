/**
 * A failed scan marks its metadata.json (#287).
 *
 * metadata.json is written before the scan starts. When the scan then fails, or
 * Python stops during it, the file is marked `scan_failed`, so tools reading the
 * scan folders can tell it from a complete scan. Nothing is deleted.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { ScanResult, ScannerSettings } from '../../src/types/scanner';

const mockScanCreate = vi.fn();
const db = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('../../src/main/database', () => ({
  getDatabase: vi.fn(() => db.current),
}));

import { ScannerProcess } from '../../src/main/cylinderscan/scanner-process';
import {
  isScanMetadataFailed,
  markMetadataScanFailed,
  type ScanMetadataJson,
} from '../../src/main/cylinderscan/scan-metadata-json';
import { fakeScannerDb } from './helpers/fake-scanner-db';

const FRAMES = 72;

/** Writes frame files 001.png to `count` into `dir`, plus a file that isn't a frame. */
function writeFrames(dir: string, count: number) {
  for (let i = 1; i <= count; i++) {
    fs.writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}.png`), '');
  }
  fs.writeFileSync(path.join(dir, 'preview.jpg'), '');
}

function buildSettings(outputDir: string): ScannerSettings {
  return {
    camera: { exposure_time: 10000, gain: 100, gamma: 1.0 },
    daq: {
      device_name: 'cDAQ1Mod1',
      sampling_rate: 40000,
      step_pin: 0,
      dir_pin: 1,
      steps_per_revolution: 6400,
      num_frames: FRAMES,
      seconds_per_rot: 7.0,
    },
    num_frames: FRAMES,
    output_path: outputDir,
    metadata: {
      experiment_id: 'exp-001',
      phenotyper_id: 'user-001',
      scanner_name: 'TestScanner',
      plant_id: 'plant-001',
      plant_age_days: 14,
      wave_number: 1,
    },
  };
}

describe('ScannerProcess: a failed scan marks metadata.json (#287)', () => {
  let testDir: string;
  let outputDir: string;
  let scanResponse: () => Promise<unknown>;
  let scanner: ScannerProcess;
  let errorEvents: string[];

  const readMetadata = (): ScanMetadataJson =>
    JSON.parse(fs.readFileSync(path.join(outputDir, 'metadata.json'), 'utf-8'));

  beforeEach(() => {
    db.current = fakeScannerDb(mockScanCreate, 14);
    mockScanCreate.mockReset();
    mockScanCreate.mockResolvedValue({ id: 'scan-1' });
    testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-failed-scan-'));
    outputDir = path.join(testDir, 'scan-output');
    fs.mkdirSync(outputDir, { recursive: true });

    const mockPythonProcess = {
      on: vi.fn(),
      sendCommand: vi.fn(async (command: { action: string }) =>
        command.action === 'scan' ? scanResponse() : { success: true }
      ),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    scanner = new ScannerProcess(mockPythonProcess as any);
    errorEvents = [];
    scanner.onError((error) => errorEvents.push(error));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    fs.rmSync(testDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('marks a scan whose result failed, keeping every other field', async () => {
    const error = 'Only 31/72 frames captured';
    scanResponse = async () => {
      writeFrames(outputDir, 31);
      return {
        success: false,
        frames_captured: 31,
        output_path: outputDir,
        error,
      };
    };
    await scanner.initialize(buildSettings(outputDir));

    const result = await scanner.scan();

    expect(result.success).toBe(false);
    const metadata = readMetadata();
    expect(metadata).toMatchObject({
      scan_failed: true,
      frames_captured: 31,
      scan_error: error,
      plant_id: 'plant-001',
      num_frames: FRAMES,
    });
    expect(isScanMetadataFailed(metadata)).toBe(true);
    expect(errorEvents).toEqual([error]);
  });

  it("counts the frame files on disk, not Python's count, which stays 0 when one save fails", async () => {
    const error = 'Scan failed: [Errno 28] No space left on device';
    scanResponse = async () => {
      writeFrames(outputDir, 71);
      return {
        success: false,
        frames_captured: 0,
        output_path: outputDir,
        error,
      };
    };
    await scanner.initialize(buildSettings(outputDir));

    await scanner.scan();

    expect(readMetadata()).toMatchObject({
      scan_failed: true,
      frames_captured: 71,
      scan_error: error,
    });
  });

  it('marks a scan that failed because Python stopped, and still reports the failure', async () => {
    scanResponse = async () => {
      writeFrames(outputDir, 12);
      throw new Error('Python process exited with code 1: CameraError: lost');
    };
    await scanner.initialize(buildSettings(outputDir));

    await expect(scanner.scan()).rejects.toThrow(
      'Python process exited with code 1: CameraError: lost'
    );

    const metadata = readMetadata();
    expect(metadata.scan_failed).toBe(true);
    expect(metadata.scan_error).toBe(
      'Python process exited with code 1: CameraError: lost'
    );
    expect(metadata.frames_captured).toBe(12);
  });

  it("doesn't mark a successful scan", async () => {
    fs.writeFileSync(path.join(outputDir, '001.png'), '');
    scanResponse = async () => ({
      success: true,
      frames_captured: FRAMES,
      output_path: outputDir,
    });
    await scanner.initialize(buildSettings(outputDir));

    const result: ScanResult = await scanner.scan();

    expect(result.success).toBe(true);
    const metadata = readMetadata();
    expect(metadata).not.toHaveProperty('scan_failed');
    expect(metadata).not.toHaveProperty('frames_captured');
    expect(metadata).not.toHaveProperty('scan_error');
    expect(isScanMetadataFailed(metadata)).toBe(false);
  });

  it("logs a file that can't be marked, and still reports the scan's own error", async () => {
    const error = 'Scan failed: DAQ execution failed: unplugged';
    scanResponse = async () => {
      // The folder's metadata.json disappears during the scan.
      fs.rmSync(path.join(outputDir, 'metadata.json'));
      return {
        success: false,
        frames_captured: 0,
        output_path: outputDir,
        error,
      };
    };
    await scanner.initialize(buildSettings(outputDir));

    const result = await scanner.scan();

    expect(result.error).toBe(error);
    expect(errorEvents).toEqual([error]);
    expect(console.error).toHaveBeenCalledWith(
      "[Scanner] Couldn't mark metadata.json as a failed scan:",
      expect.any(String)
    );
  });
});

describe('scan-metadata-json: failed-scan fields', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-mark-failed-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads a file without scan_failed as not failed', () => {
    const legacy = { plant_id: 'p1' } as unknown as ScanMetadataJson;
    expect(isScanMetadataFailed(legacy)).toBe(false);
  });

  it('marks the file atomically, leaving no .tmp file behind', () => {
    const file = path.join(dir, 'metadata.json');
    fs.writeFileSync(file, JSON.stringify({ plant_id: 'p1', deleted: false }));

    markMetadataScanFailed(dir, { error: 'boom', framesCaptured: 3 });

    expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual({
      plant_id: 'p1',
      deleted: false,
      scan_failed: true,
      frames_captured: 3,
      scan_error: 'boom',
    });
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('throws when the folder has no metadata.json', () => {
    expect(() => markMetadataScanFailed(dir, { error: 'boom' })).toThrow();
  });
});
