// @vitest-environment node
/**
 * GraviScan downloads when the USB drive itself fails part-way (full,
 * unplugged, read-only), and the checks made just before writing. Uses a
 * real SQLite database and temporary folders for the images and the drive.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { PrismaClient } from '@prisma/client';
import { createTestDatabase, type TestDatabase } from './helpers/test-database';
import {
  SCAN_IN_PROGRESS_MESSAGE,
  downloadExperimentImages,
  type DownloadDeps,
} from '../../src/main/graviscan-download';
import { READ_ONLY_DRIVE_MESSAGE } from '../../src/main/graviscan-download-destination';
import {
  driveProblem,
  syncFolder,
} from '../../src/main/graviscan-download-files';

const TEMP_PREFIX = 'bloom-test-dl-drive-';
const noChmod = process.platform === 'win32' || process.getuid?.() === 0;

let tdb: TestDatabase;
let db: PrismaClient;
let srcDir: string;
let driveDir: string;
const locked: string[] = [];

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
}

/** Remove only a folder this file created. */
function removeOwnTempDir(dir: string) {
  const resolved = path.resolve(dir);
  if (
    path.dirname(resolved) === path.resolve(os.tmpdir()) &&
    path.basename(resolved).startsWith(TEMP_PREFIX)
  ) {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}

/** Make `dir` read-only, as a drive that stopped taking writes is. */
function lock(dir: string) {
  fs.chmodSync(dir, 0o555);
  locked.push(dir);
}

beforeEach(async () => {
  tdb = await createTestDatabase();
  db = tdb.db;
  srcDir = tempDir();
  driveDir = tempDir();
}, 30_000);

afterEach(async () => {
  for (const dir of locked.splice(0)) fs.chmodSync(dir, 0o755);
  await tdb.close();
  removeOwnTempDir(srcDir);
  removeOwnTempDir(driveDir);
});

function deps(overrides: Partial<DownloadDeps> = {}): DownloadDeps {
  return {
    db,
    externalDrive: async () => 'writable',
    chooseFolder: async () => driveDir,
    checkFolder: async () => null,
    resolvePath: (p) => p,
    isScanActive: () => false,
    inFlight: new Set(),
    diskSpace: async () => ({ freeBytes: 1e12, totalBytes: 2e12 }),
    ...overrides,
  };
}

/** An experiment of `count` scans in wave 0, each with one 10-byte image. */
async function experiment(name: string, count: number) {
  const [phenotyper, scanner] = await Promise.all([
    db.phenotyper.create({ data: { name: 'Pat', email: 'pat@x.org' } }),
    db.graviScanner.create({ data: { name: 'Epson' } }),
  ]);
  const exp = await db.experiment.create({
    data: { name, species: 'Arabidopsis', experiment_type: 'graviscan' },
  });
  for (let i = 0; i < count; i++) {
    const image = path.join(srcDir, `img_${String(i).padStart(3, '0')}.tif`);
    fs.writeFileSync(image, Buffer.alloc(10, 7));
    await db.graviScan.create({
      data: {
        experiment_id: exp.id,
        phenotyper_id: phenotyper.id,
        scanner_id: scanner.id,
        wave_number: 0,
        plate_index: '00',
        capture_date: new Date(Date.UTC(2026, 11, 1) + i * 1000),
        path: image,
        grid_mode: '4grid',
        resolution: 1200,
        images: { create: { path: image } },
      },
    });
  }
  return { experimentId: exp.id, experimentName: name, waveNumber: 0 };
}

const errno = (code: string) =>
  Object.assign(new Error(`${code}: failed`), { code });

/** Copies `good` files, then fails every copy with `fail()`. */
function copyThenFail(good: number, fail: (dest: string) => Error) {
  const calls = { count: 0 };
  const copyFile = async (src: string, dest: string) => {
    calls.count++;
    if (calls.count > good) {
      // Fail after the good copies running alongside have finished.
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw fail(dest);
    }
    await fs.promises.copyFile(src, dest);
  };
  return { calls, copyFile };
}

describe('a download when the drive fails part-way', () => {
  it('stops and says the drive is full', async () => {
    const params = await experiment('Exp', 20);
    const { calls, copyFile } = copyThenFail(5, () => errno('ENOSPC'));

    const result = await downloadExperimentImages(deps({ copyFile }), params);

    expect(result).toMatchObject({
      success: false,
      reason: 'failed',
      total: 20,
      copied: 5,
      errors: ['the drive is full'],
      savedTo: path.join(driveDir, 'Exp'),
    });
    // Every worker stops after its first failure, instead of trying the
    // remaining files one by one.
    expect(calls.count).toBeLessThan(20);
  });

  it.skipIf(noChmod)(
    'stops and says the drive was disconnected when the folder can no longer be written',
    async () => {
      const params = await experiment('Exp', 20);
      const { copyFile } = copyThenFail(3, (dest) => {
        lock(path.dirname(dest)); // the wave folder
        return errno('EIO');
      });

      const result = await downloadExperimentImages(deps({ copyFile }), params);

      expect(result).toMatchObject({
        reason: 'failed',
        copied: 3,
        errors: ['the drive was disconnected or can no longer be written'],
      });
    }
  );

  it('stops and says the drive stopped responding on an input/output error', async () => {
    const params = await experiment('Exp', 8);
    const { copyFile } = copyThenFail(2, () => errno('EIO'));

    const result = await downloadExperimentImages(deps({ copyFile }), params);

    expect(result).toMatchObject({
      reason: 'failed',
      copied: 2,
      errors: ['the drive stopped responding (input/output error)'],
    });
  });

  it('goes on past one image that is missing from the station', async () => {
    const params = await experiment('Exp', 4);
    // One stored path points at a file that isn't on the station.
    const resolvePath = (p: string) =>
      p.endsWith('img_001.tif') ? path.join(srcDir, 'not-there.tif') : p;

    const result = await downloadExperimentImages(
      deps({ resolvePath }),
      params
    );

    expect(result.reason).toBeUndefined();
    expect(result).toMatchObject({ success: false, total: 4, copied: 3 });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/^not-there\.tif: /);
  });
});

describe('checks before a download writes anything', () => {
  it('says the drive is read-only, without opening the folder dialog', async () => {
    const params = await experiment('Exp', 2);
    let dialogs = 0;

    const result = await downloadExperimentImages(
      deps({
        externalDrive: async () => 'read-only',
        chooseFolder: async () => {
          dialogs++;
          return driveDir;
        },
      }),
      params
    );

    expect(result).toMatchObject({
      success: false,
      reason: 'read-only-drive',
      errors: [READ_ONLY_DRIVE_MESSAGE],
    });
    expect(dialogs).toBe(0);
  });

  it('checks the folder again just before writing', async () => {
    const params = await experiment('Exp', 2);
    const answers = [
      null,
      "The folder can't be opened. Is the drive still plugged in?",
    ];
    const checked: string[] = [];

    const result = await downloadExperimentImages(
      deps({
        checkFolder: async (dir) => {
          checked.push(dir);
          return answers[checked.length - 1] ?? null;
        },
      }),
      params
    );

    expect(checked).toEqual([driveDir, driveDir]);
    expect(result).toMatchObject({ reason: 'not-external', copied: 0 });
    expect(fs.readdirSync(driveDir)).toEqual([]);
  });

  it('refuses when a scan starts while the wave is being read', async () => {
    const params = await experiment('Exp', 2);
    let asked = 0;

    const result = await downloadExperimentImages(
      deps({ isScanActive: () => ++asked > 1 }),
      params
    );

    expect(result).toMatchObject({
      reason: 'scan-in-progress',
      errors: [SCAN_IN_PROGRESS_MESSAGE],
    });
    expect(fs.readdirSync(driveDir)).toEqual([]);
  });

  it('names the folder so a USB drive accepts it, and keeps the real name in the CSV', async () => {
    const params = await experiment('Drought 12:00', 1);

    const result = await downloadExperimentImages(deps(), params);

    expect(result.savedTo).toBe(path.join(driveDir, 'Drought 12_00'));
    const csv = fs.readFileSync(
      path.join(driveDir, 'Drought 12_00', 'wave_0', 'metadata.csv'),
      'utf-8'
    );
    expect(csv.split('\n')[1]).toMatch(/^Drought 12:00,0,/);
  });

  it('keeps a name like ../x inside the chosen folder', async () => {
    const params = await experiment('../x', 1);

    const result = await downloadExperimentImages(deps(), params);

    expect(result).toMatchObject({ success: true, copied: 1 });
    expect(path.dirname(result.savedTo ?? '')).toBe(driveDir);
  });
});

describe('driveProblem', () => {
  it('is null for an error about one file, on a drive that still works', async () => {
    const missing = path.join(srcDir, 'missing.tif');
    expect(await driveProblem(errno('ENOENT'), driveDir, missing)).toBeNull();
  });

  it('names a full or read-only drive whatever the folder', async () => {
    expect(await driveProblem(errno('EDQUOT'), driveDir)).toBe(
      'the drive is full'
    );
    expect(await driveProblem(errno('EROFS'), driveDir)).toBe(
      'the drive became read-only'
    );
  });

  it('says disconnected when the folder being written is gone', async () => {
    expect(
      await driveProblem(errno('ENOENT'), path.join(driveDir, 'gone'))
    ).toBe('the drive was disconnected or can no longer be written');
  });

  it('blames the station, not the drive, for an I/O error reading a missing image', async () => {
    const missing = path.join(srcDir, 'missing.tif');
    expect(await driveProblem(errno('EIO'), driveDir, missing)).toBeNull();
  });
});

describe('syncFolder', () => {
  it('flushes a folder that exists, and fails for one that does not', async () => {
    await expect(syncFolder(driveDir)).resolves.toBeUndefined();
    await expect(syncFolder(path.join(driveDir, 'gone'))).rejects.toThrow(
      /ENOENT/
    );
  });
});
