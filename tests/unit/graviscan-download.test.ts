// @vitest-environment node
/**
 * Tests for GraviScan image download, against a real SQLite database and
 * temporary folders for the source images and the Downloads folder.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { PrismaClient } from '@prisma/client';
import { createTestDatabase, type TestDatabase } from './helpers/test-database';
import {
  ALREADY_DOWNLOADING_MESSAGE,
  DOWNLOAD_BATCH_SIZE,
  DOWNLOAD_COPY_CONCURRENCY,
  DOWNLOAD_PROGRESS_INTERVAL_MS,
  SCAN_IN_PROGRESS_MESSAGE,
  downloadExperimentImages,
  type DownloadDbLike,
  type DownloadDeps,
  WAVE_REQUIRED_MESSAGE,
} from '../../src/main/graviscan-download';
import { NO_DRIVE_MESSAGE } from '../../src/main/graviscan-download-destination';
import type {
  DownloadImagesParams,
  DownloadProgress,
} from '../../src/types/graviscan';

const TEMP_PREFIX = 'bloom-test-dl-';
const PLENTY_OF_SPACE = { freeBytes: 1e12, totalBytes: 2e12 };

let tdb: TestDatabase;
let db: PrismaClient;
let srcDir: string;
let downloadsDir: string;
let ids: { phenotyper: string; scanner: string };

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

beforeEach(async () => {
  tdb = await createTestDatabase();
  db = tdb.db;
  srcDir = tempDir();
  downloadsDir = tempDir();
  const [phenotyper, scanner] = await Promise.all([
    db.phenotyper.create({ data: { name: 'Pat', email: 'pat@x.org' } }),
    db.graviScanner.create({ data: { name: 'Epson' } }),
  ]);
  ids = { phenotyper: phenotyper.id, scanner: scanner.id };
}, 30_000);

afterEach(async () => {
  await tdb.close();
  removeOwnTempDir(srcDir);
  removeOwnTempDir(downloadsDir);
});

function deps(overrides: Partial<DownloadDeps> = {}): DownloadDeps {
  return {
    db,
    externalDrive: async () => 'writable',
    chooseFolder: async () => downloadsDir,
    checkFolder: async () => null,
    resolvePath: (p) => (p.includes('unresolvable') ? null : p),
    isScanActive: () => false,
    inFlight: new Set(),
    diskSpace: async () => PLENTY_OF_SPACE,
    ...overrides,
  };
}

/** A source image file of `bytes` bytes; returns its path. */
function sourceFile(name: string, bytes = 1000) {
  const file = path.join(srcDir, name);
  fs.writeFileSync(file, Buffer.alloc(bytes, 7));
  return file;
}

async function addScan(
  experimentId: string,
  opts: {
    wave: number;
    plate: string;
    capture: string;
    image: string;
    barcode?: string;
    transplant?: string;
    note?: string;
    deleted?: boolean;
  }
) {
  return db.graviScan.create({
    data: {
      experiment_id: experimentId,
      phenotyper_id: ids.phenotyper,
      scanner_id: ids.scanner,
      wave_number: opts.wave,
      plate_index: opts.plate,
      plate_barcode: opts.barcode ?? null,
      transplant_date: opts.transplant ? new Date(opts.transplant) : null,
      custom_note: opts.note ?? null,
      capture_date: new Date(opts.capture),
      path: opts.image,
      grid_mode: '4grid',
      resolution: 1200,
      deleted: opts.deleted ?? false,
      images: { create: { path: opts.image } },
    },
  });
}

/** An experiment of `count` scans in wave 0, each with one image file. */
async function bigExperiment(name: string, count: number) {
  const exp = await db.experiment.create({
    data: { name, species: 'Arabidopsis', experiment_type: 'graviscan' },
  });
  const base = Date.UTC(2026, 11, 1);
  const scans = Array.from({ length: count }, (_, i) => ({
    id: `${name}-scan-${String(i).padStart(5, '0')}`,
    experiment_id: exp.id,
    phenotyper_id: ids.phenotyper,
    scanner_id: ids.scanner,
    wave_number: 0,
    plate_index: String(i % 4).padStart(2, '0'),
    capture_date: new Date(base + i * 1000),
    path: '',
    grid_mode: '4grid',
    resolution: 1200,
  }));
  await db.graviScan.createMany({ data: scans });
  await db.graviImage.createMany({
    data: scans.map((scan, i) => ({
      graviscan_id: scan.id,
      path: sourceFile(`${name}_${String(i).padStart(5, '0')}.tif`, 10),
    })),
  });
  return exp;
}

const read = (...parts: string[]) =>
  fs.readFileSync(path.join(downloadsDir, ...parts), 'utf-8');

describe('downloadExperimentImages', () => {
  it('writes the same folders, files and CSVs as before', async () => {
    const linked = await db.accessions.create({
      data: {
        name: 'wave1-sheet',
        graviPlateAccessions: {
          create: {
            plate_id: 'P1',
            accession: 'Col-0',
            transplant_date: new Date('2026-11-01T00:00:00Z'),
            custom_note: 'n1',
            sections: {
              create: { plate_section_id: 'S1', plant_qr: 'qr1', medium: 'MS' },
            },
          },
        },
      },
    });
    const legacy = await db.accessions.create({
      data: {
        name: 'legacy-sheet',
        graviPlateAccessions: {
          create: { plate_id: 'P2', accession: 'Ler' },
        },
      },
    });
    const exp = await db.experiment.create({
      data: {
        name: 'GA-Root',
        species: 'Arabidopsis',
        experiment_type: 'graviscan',
        accession_id: legacy.id,
      },
    });
    await db.graviExperimentWaveMetadata.create({
      data: { experiment_id: exp.id, wave_number: 1, accession_id: linked.id },
    });

    await addScan(exp.id, {
      wave: 1,
      plate: '00',
      barcode: 'P1',
      capture: '2026-12-01T10:00:00Z',
      transplant: '2026-11-01T00:00:00Z',
      note: 'dry, cracked',
      image: sourceFile('a.tif'),
    });
    await addScan(exp.id, {
      wave: 1,
      plate: '01',
      barcode: 'P9',
      capture: '2026-12-01T10:01:00Z',
      image: sourceFile('b.tif'),
    });
    await addScan(exp.id, {
      wave: 1,
      plate: '02',
      capture: '2026-12-01T10:02:00Z',
      image: sourceFile('c.tif'),
      deleted: true,
    });
    await addScan(exp.id, {
      wave: 2,
      plate: '00',
      barcode: 'P2',
      capture: '2026-12-02T11:00:00Z',
      image: sourceFile('d.tif'),
    });
    await addScan(exp.id, {
      wave: 2,
      plate: '01',
      barcode: 'P2',
      capture: '2026-12-02T11:01:00Z',
      image: path.join(srcDir, 'unresolvable.tif'),
    });
    await addScan(exp.id, {
      wave: 2,
      plate: '01',
      barcode: 'P2',
      capture: '2026-12-02T11:02:00Z',
      image: path.join(srcDir, 'gone.tif'), // in the database, not on disk
    });

    const wave1 = await downloadExperimentImages(deps(), {
      experimentId: exp.id,
      experimentName: 'GA-Root',
      waveNumber: 1,
    });
    const wave2 = await downloadExperimentImages(deps(), {
      experimentId: exp.id,
      experimentName: 'GA-Root',
      waveNumber: 2,
    });

    expect(wave1).toEqual({
      success: true,
      total: 2,
      copied: 2,
      errors: [],
      savedTo: path.join(downloadsDir, 'GA-Root'),
    });
    expect(wave2).toMatchObject({
      success: false,
      total: 2,
      copied: 1,
      savedTo: path.join(downloadsDir, 'GA-Root'),
    });
    expect(wave2.errors).toHaveLength(1);
    expect(wave2.errors[0]).toMatch(/^gone\.tif: /);

    expect(fs.readdirSync(path.join(downloadsDir, 'GA-Root')).sort()).toEqual([
      'wave_1',
      'wave_2',
    ]);
    expect(
      fs.readdirSync(path.join(downloadsDir, 'GA-Root', 'wave_1')).sort()
    ).toEqual(['a.tif', 'b.tif', 'metadata.csv', 'plates.csv', 'sections.csv']);
    expect(
      fs.readdirSync(path.join(downloadsDir, 'GA-Root', 'wave_2')).sort()
    ).toEqual(['d.tif', 'metadata.csv', 'plates.csv']);

    const META =
      'experiment,wave_number,plate_barcode,plate_index,grid_mode,capture_date,accession,transplant_date,custom_note,image_filename';
    expect(read('GA-Root', 'wave_1', 'metadata.csv')).toBe(
      [
        META,
        'GA-Root,1,P1,00,4grid,2026-12-01T10:00:00.000Z,Col-0,2026-11-01,"dry, cracked",a.tif',
        'GA-Root,1,P9,01,4grid,2026-12-01T10:01:00.000Z,,,,b.tif',
      ].join('\n') + '\n'
    );
    expect(read('GA-Root', 'wave_1', 'plates.csv')).toBe(
      'experiment,wave_number,plate_id,accession,transplant_date,custom_note\n' +
        'GA-Root,1,P1,Col-0,2026-11-01,n1\n'
    );
    expect(read('GA-Root', 'wave_1', 'sections.csv')).toBe(
      'experiment,wave_number,plate_id,section_id,plant_qr,medium\n' +
        'GA-Root,1,P1,S1,qr1,MS\n'
    );
    expect(read('GA-Root', 'wave_2', 'metadata.csv')).toBe(
      [
        META,
        'GA-Root,2,P2,00,4grid,2026-12-02T11:00:00.000Z,Ler,,,d.tif',
        'GA-Root,2,P2,01,4grid,2026-12-02T11:02:00.000Z,Ler,,,gone.tif',
      ].join('\n') + '\n'
    );
    expect(read('GA-Root', 'wave_2', 'plates.csv')).toBe(
      'experiment,wave_number,plate_id,accession,transplant_date,custom_note\n' +
        'GA-Root,2,P2,Ler,,\n'
    );
  });

  it('refuses a download without one valid wave, and writes nothing', async () => {
    const exp = await db.experiment.create({
      data: {
        name: 'Exp',
        species: 'Arabidopsis',
        experiment_type: 'graviscan',
      },
    });
    await addScan(exp.id, {
      wave: 1,
      plate: '00',
      capture: '2026-12-01T10:00:00Z',
      image: sourceFile('w1.tif'),
    });
    const inFlight = new Set<string>();
    // Callers that get around the type: no wave, null, a fraction, negative.
    for (const waveNumber of [undefined, null, 1.5, -1, '1']) {
      const result = await downloadExperimentImages(deps({ inFlight }), {
        experimentId: exp.id,
        experimentName: 'Exp',
        waveNumber,
      } as unknown as DownloadImagesParams);
      expect(result).toEqual({
        success: false,
        total: 0,
        copied: 0,
        errors: [WAVE_REQUIRED_MESSAGE],
        reason: 'wave-required',
      });
    }
    expect(inFlight.size).toBe(0);
    expect(fs.readdirSync(downloadsDir)).toEqual([]);
  });

  it('downloads only the wave asked for', async () => {
    const exp = await db.experiment.create({
      data: {
        name: 'Exp',
        species: 'Arabidopsis',
        experiment_type: 'graviscan',
      },
    });
    await addScan(exp.id, {
      wave: 1,
      plate: '00',
      capture: '2026-12-01T10:00:00Z',
      image: sourceFile('w1.tif'),
    });
    await addScan(exp.id, {
      wave: 2,
      plate: '00',
      capture: '2026-12-02T10:00:00Z',
      image: sourceFile('w2.tif'),
    });

    const result = await downloadExperimentImages(deps(), {
      experimentId: exp.id,
      experimentName: 'Exp',
      waveNumber: 2,
    });

    expect(result).toMatchObject({ success: true, total: 1, copied: 1 });
    expect(fs.readdirSync(path.join(downloadsDir, 'Exp'))).toEqual(['wave_2']);
  });

  it(`reads at most ${DOWNLOAD_BATCH_SIZE} scans at a time, and copies every file`, async () => {
    const exp = await bigExperiment('Big', 2000);
    const reads: { idsOnly: boolean; rows: number }[] = [];
    const counting = {
      graviScan: {
        findMany: async (
          args: Parameters<PrismaClient['graviScan']['findMany']>[0]
        ) => {
          const rows = await db.graviScan.findMany(args);
          const select = args?.select as Record<string, unknown> | undefined;
          reads.push({
            idsOnly:
              select !== undefined && Object.keys(select).join() === 'id',
            rows: rows.length,
          });
          return rows;
        },
      },
      graviExperimentWaveMetadata: db.graviExperimentWaveMetadata,
      experiment: db.experiment,
    } as unknown as DownloadDbLike;

    const result = await downloadExperimentImages(deps({ db: counting }), {
      experimentId: exp.id,
      experimentName: 'Big',
      waveNumber: 0,
    });

    expect(result).toMatchObject({ success: true, total: 2000, copied: 2000 });
    const fullReads = reads.filter((r) => !r.idsOnly);
    expect(fullReads.length).toBeGreaterThan(0);
    for (const r of fullReads) expect(r.rows).toBeLessThanOrEqual(500);
    expect(reads.filter((r) => r.idsOnly)).toHaveLength(1);
    const files = fs.readdirSync(path.join(downloadsDir, 'Big', 'wave_0'));
    expect(files.filter((f) => f.endsWith('.tif'))).toHaveLength(2000);
    const rows = read('Big', 'wave_0', 'metadata.csv').trim().split('\n');
    expect(rows).toHaveLength(2001);
    expect(rows[1]).toMatch(/,Big_00000\.tif$/);
    expect(rows[2000]).toMatch(/,Big_01999\.tif$/);
  }, 60_000);

  it('refuses before writing anything when the disk is too small', async () => {
    const exp = await db.experiment.create({
      data: {
        name: 'Exp',
        species: 'Arabidopsis',
        experiment_type: 'graviscan',
      },
    });
    for (const [i, name] of ['a.tif', 'b.tif', 'c.tif'].entries()) {
      await addScan(exp.id, {
        wave: 0,
        plate: `0${i}`,
        capture: `2026-12-01T10:0${i}:00Z`,
        image: sourceFile(name, 1000),
      });
    }
    // 1 GB must stay free; 500 bytes over that is not enough for 3,000.
    const diskSpace = async () => ({
      freeBytes: 1e9 + 500,
      totalBytes: 100e9,
    });

    const result = await downloadExperimentImages(deps({ diskSpace }), {
      experimentId: exp.id,
      experimentName: 'Exp',
      waveNumber: 0,
    });

    expect(result).toMatchObject({
      success: false,
      reason: 'not-enough-space',
      neededBytes: 3000,
      freeBytes: 1e9 + 500,
      copied: 0,
    });
    expect(result.errors[0]).toBe(
      'Not enough space on the drive: this wave needs 0.0 GB and 1.0 GB is free (1.0 GB is kept free).'
    );
    expect(fs.readdirSync(downloadsDir)).toEqual([]);
  });

  it('downloads when the files and 1 GB still fit on the drive', async () => {
    const exp = await bigExperiment('Exp', 3);
    const diskSpace = async () => ({ freeBytes: 1e9 + 30, totalBytes: 2e9 });

    const result = await downloadExperimentImages(deps({ diskSpace }), {
      experimentId: exp.id,
      experimentName: 'Exp',
      waveNumber: 0,
    });

    expect(result).toMatchObject({ success: true, copied: 3 });
  });

  it('refuses while a scan is in progress, and writes nothing', async () => {
    const exp = await bigExperiment('Exp', 3);

    const result = await downloadExperimentImages(
      deps({ isScanActive: () => true }),
      { experimentId: exp.id, experimentName: 'Exp', waveNumber: 0 }
    );

    expect(result).toMatchObject({
      success: false,
      reason: 'scan-in-progress',
      errors: [SCAN_IN_PROGRESS_MESSAGE],
    });
    expect(fs.readdirSync(downloadsDir)).toEqual([]);
  });

  it('refuses any second download while one is running', async () => {
    const a = await bigExperiment('A', 2);
    const b = await bigExperiment('B', 2);
    const inFlight = new Set<string>();
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let started!: () => void;
    const copyStarted = new Promise<void>((resolve) => (started = resolve));
    const slowCopy = async (src: string, dest: string) => {
      started();
      await released;
      await fs.promises.copyFile(src, dest);
    };

    const first = downloadExperimentImages(
      deps({ inFlight, copyFile: slowCopy }),
      { experimentId: a.id, experimentName: 'A', waveNumber: 0 }
    );
    await copyStarted;

    const again = await downloadExperimentImages(deps({ inFlight }), {
      experimentId: a.id,
      experimentName: 'A',
      waveNumber: 0,
    });
    const other = await downloadExperimentImages(deps({ inFlight }), {
      experimentId: b.id,
      experimentName: 'B',
      waveNumber: 0,
    });
    release();

    expect(again).toMatchObject({
      success: false,
      reason: 'already-downloading',
      errors: [ALREADY_DOWNLOADING_MESSAGE],
    });
    expect(other).toMatchObject({
      success: false,
      reason: 'already-downloading',
    });
    expect(await first).toMatchObject({ success: true, copied: 2 });
    expect(inFlight.size).toBe(0);
  });

  it('lets the experiment download again after a failure', async () => {
    const exp = await bigExperiment('Exp', 2);
    const inFlight = new Set<string>();

    await expect(
      downloadExperimentImages(
        deps({
          inFlight,
          resolvePath: () => {
            throw new Error('disk unplugged');
          },
        }),
        { experimentId: exp.id, experimentName: 'Exp', waveNumber: 0 }
      )
    ).rejects.toThrow('disk unplugged');
    expect(inFlight.size).toBe(0);

    const retry = await downloadExperimentImages(deps({ inFlight }), {
      experimentId: exp.id,
      experimentName: 'Exp',
      waveNumber: 0,
    });
    expect(retry).toMatchObject({ success: true, copied: 2 });
  });

  it(`reports progress in bytes for its experiment and wave, at most every ${DOWNLOAD_PROGRESS_INTERVAL_MS} ms`, async () => {
    const exp = await bigExperiment('Exp', 20);
    const events: DownloadProgress[] = [];
    let clock = 0;
    const now = () => (clock += 100); // each check is 100 ms later

    const result = await downloadExperimentImages(
      deps({ onProgress: (p) => events.push(p), now }),
      { experimentId: exp.id, experimentName: 'Exp', waveNumber: 0 }
    );

    expect(result.copied).toBe(20);
    expect(events[0]).toEqual({
      experimentId: exp.id,
      experimentName: 'Exp',
      waveNumber: 0,
      filesDone: 0,
      filesTotal: 20,
      bytesDone: 0,
      bytesTotal: 200,
      done: false,
    });
    expect(events.filter((e) => e.done)).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      done: true,
      filesDone: 20,
      filesTotal: 20,
      bytesDone: 200,
      bytesTotal: 200,
    });
    // 20 copies at 100 ms each: about one event per 300 ms, not one per file.
    expect(events.length).toBeLessThan(12);
    expect(events.length).toBeGreaterThan(3);
  });

  it(`copies up to ${DOWNLOAD_COPY_CONCURRENCY} files at the same time`, async () => {
    const exp = await bigExperiment('Exp', 12);
    let active = 0;
    let most = 0;
    const copyFile = async (src: string, dest: string) => {
      active++;
      most = Math.max(most, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await fs.promises.copyFile(src, dest);
      active--;
    };

    const result = await downloadExperimentImages(deps({ copyFile }), {
      experimentId: exp.id,
      experimentName: 'Exp',
      waveNumber: 0,
    });

    expect(result.copied).toBe(12);
    expect(most).toBe(DOWNLOAD_COPY_CONCURRENCY);
  });

  it('says to plug in a drive, without opening the folder dialog, when none is plugged in', async () => {
    const exp = await bigExperiment('Exp', 2);
    let dialogs = 0;

    const result = await downloadExperimentImages(
      deps({
        externalDrive: async () => 'none',
        chooseFolder: async () => {
          dialogs++;
          return downloadsDir;
        },
      }),
      { experimentId: exp.id, experimentName: 'Exp', waveNumber: 0 }
    );

    expect(result).toMatchObject({
      success: false,
      reason: 'no-drive',
      errors: [NO_DRIVE_MESSAGE],
    });
    expect(dialogs).toBe(0);
    expect(fs.readdirSync(downloadsDir)).toEqual([]);
  });

  it('writes nothing when the operator cancels the folder dialog', async () => {
    const exp = await bigExperiment('Exp', 2);
    const inFlight = new Set<string>();

    const result = await downloadExperimentImages(
      deps({ inFlight, chooseFolder: async () => null }),
      { experimentId: exp.id, experimentName: 'Exp', waveNumber: 0 }
    );

    expect(result).toEqual({
      success: false,
      total: 0,
      copied: 0,
      errors: [],
      reason: 'cancelled',
    });
    expect(inFlight.size).toBe(0);
    expect(fs.readdirSync(downloadsDir)).toEqual([]);
  });

  it('refuses a folder that is not on an external drive, and writes nothing', async () => {
    const exp = await bigExperiment('Exp', 2);
    const checked: string[] = [];
    const checkFolder = async (dir: string) => {
      checked.push(dir);
      return 'Choose a folder on a USB drive.';
    };

    const result = await downloadExperimentImages(deps({ checkFolder }), {
      experimentId: exp.id,
      experimentName: 'Exp',
      waveNumber: 0,
    });

    expect(checked).toEqual([downloadsDir]);
    expect(result).toMatchObject({
      success: false,
      reason: 'not-external',
      errors: ['Choose a folder on a USB drive.'],
    });
    expect(fs.readdirSync(downloadsDir)).toEqual([]);
  });

  it('reports a write that stops part-way, and still ends the progress', async () => {
    const exp = await bigExperiment('Exp', 3);
    const events: DownloadProgress[] = [];
    // The chosen folder is a file, so the wave folder can't be made.
    const notAFolder = path.join(downloadsDir, 'drive');
    fs.writeFileSync(notAFolder, '');

    const result = await downloadExperimentImages(
      deps({
        chooseFolder: async () => notAFolder,
        onProgress: (p) => events.push(p),
      }),
      { experimentId: exp.id, experimentName: 'Exp', waveNumber: 0 }
    );

    expect(result).toMatchObject({
      success: false,
      reason: 'failed',
      total: 3,
      copied: 0,
      savedTo: path.join(notAFolder, 'Exp'),
    });
    expect(result.errors).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ done: true, filesTotal: 3 });
  });

  it('returns nothing to download for an experiment with no scans', async () => {
    const exp = await db.experiment.create({
      data: {
        name: 'Empty',
        species: 'Arabidopsis',
        experiment_type: 'graviscan',
      },
    });

    const result = await downloadExperimentImages(deps(), {
      experimentId: exp.id,
      experimentName: 'Empty',
      waveNumber: 0,
    });

    expect(result).toMatchObject({ success: true, total: 0, copied: 0 });
    expect(fs.readdirSync(downloadsDir)).toEqual([]);
  });
});
