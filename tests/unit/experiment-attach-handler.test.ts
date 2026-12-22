/**
 * db:experiments:checkAttachSwitch on a copy of the migrated template database: the
 * experiment's current file, its scanned plants once each ignoring case and leaving out
 * deleted scans, and which of them the new file doesn't have.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEMPLATE_DB_ABSOLUTE_PATH } from './global-setup';
import {
  checkAttachSwitch,
  registerExperimentAttachHandlers,
} from '../../src/main/experiment-attach-handlers';

const privateDbPath =
  fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-experiment-attach-db-')) +
  path.sep +
  'dev.db';
fs.copyFileSync(TEMPLATE_DB_ABSOLUTE_PATH, privateDbPath);
const prisma = new PrismaClient({
  datasources: { db: { url: `file:${privateDbPath}` } },
});

async function clean() {
  await prisma.scan.deleteMany();
  await prisma.experiment.deleteMany();
  await prisma.plantAccessionMappings.deleteMany();
  await prisma.accessions.deleteMany();
  await prisma.phenotyper.deleteMany();
}

const file = (name: string, barcodes: string[]) =>
  prisma.accessions.create({
    data: {
      name,
      mappings: {
        create: barcodes.map((plant_barcode) => ({
          plant_barcode,
          accession_name: 'Col-0',
        })),
      },
    },
  });

async function scan(experiment_id: string, plant_id: string, deleted = false) {
  const phenotyper =
    (await prisma.phenotyper.findFirst()) ??
    (await prisma.phenotyper.create({
      data: { name: 'Emily', email: 'emily@example.org' },
    }));
  await prisma.scan.create({
    data: {
      experiment_id,
      phenotyper_id: phenotyper.id,
      scanner_name: 'SlowScanner',
      plant_id,
      path: `scans/${plant_id}-${Math.random()}`,
      num_frames: 72,
      exposure_time: 10000,
      gain: 100,
      brightness: 0,
      contrast: 0,
      gamma: 1,
      seconds_per_rot: 7,
      wave_number: 1,
      plant_age_days: 10,
      deleted,
    },
  });
}

beforeAll(() => prisma.$connect());
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
  fs.rmSync(path.dirname(privateDbPath), { recursive: true, force: true });
});
beforeEach(clean);

describe('checkAttachSwitch', () => {
  it('names the current file and the scanned plants the new file leaves out', async () => {
    const current = await file('STL_soy.xlsx', [
      'STL-001',
      'STL-002',
      'STL-003',
    ]);
    const next = await file('STL_soy_v2.xlsx', ['stl-001', 'STL-004']);
    const experiment = await prisma.experiment.create({
      data: { name: 'STL Soy', species: 'Soybean', accession_id: current.id },
    });
    await scan(experiment.id, 'STL-001');
    await scan(experiment.id, 'stl-001'); // the same plant, in another case
    await scan(experiment.id, 'STL-003');
    await scan(experiment.id, 'STL-002', true); // deleted: not counted

    expect(
      await checkAttachSwitch({ db: prisma }, experiment.id, next.id)
    ).toEqual({
      success: true,
      data: {
        currentFile: { id: current.id, name: 'STL_soy.xlsx' },
        scannedPlants: 2,
        missingPlants: ['STL-003'],
      },
    });
  });

  it('ignores case both ways: a lowercase scan matches an uppercase barcode in the new file', async () => {
    const current = await file('STL_soy.xlsx', ['STL-004']);
    const next = await file('STL_soy_v2.xlsx', ['STL-004']);
    const experiment = await prisma.experiment.create({
      data: { name: 'STL Soy', species: 'Soybean', accession_id: current.id },
    });
    await scan(experiment.id, 'stl-004');

    const result = await checkAttachSwitch(
      { db: prisma },
      experiment.id,
      next.id
    );
    expect(result.data).toMatchObject({ scannedPlants: 1, missingPlants: [] });
  });

  it("counts only the chosen experiment's scans, not other experiments'", async () => {
    const current = await file('STL_soy.xlsx', ['STL-001', 'STL-002']);
    const next = await file('STL_soy_v2.xlsx', ['STL-001', 'STL-002']);
    const experiment = await prisma.experiment.create({
      data: { name: 'STL Soy', species: 'Soybean', accession_id: current.id },
    });
    const other = await prisma.experiment.create({
      data: { name: 'KCS Lines', species: 'Soybean', accession_id: current.id },
    });
    await scan(experiment.id, 'STL-001');
    await scan(experiment.id, 'STL-002');
    await scan(other.id, 'KCS-009'); // not in the new file, but another experiment's

    const result = await checkAttachSwitch(
      { db: prisma },
      experiment.id,
      next.id
    );
    expect(result.data).toMatchObject({ scannedPlants: 2, missingPlants: [] });
  });

  it('has no current file for an experiment without one', async () => {
    const next = await file('STL_soy.xlsx', ['STL-001']);
    const experiment = await prisma.experiment.create({
      data: { name: 'New', species: 'Soybean' },
    });
    expect(
      (await checkAttachSwitch({ db: prisma }, experiment.id, next.id)).data
    ).toEqual({ currentFile: null, scannedPlants: 0, missingPlants: [] });
  });

  it('is registered as db:experiments:checkAttachSwitch and refuses bad ids', async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    registerExperimentAttachHandlers({
      ipcMain: { handle: (c, fn) => void handlers.set(c, fn) },
      db: prisma,
    });
    const handler = handlers.get('db:experiments:checkAttachSwitch')!;
    expect(await handler({}, '', 'x')).toMatchObject({ success: false });
    expect(await handler({}, 'x', 5)).toMatchObject({ success: false });
  });

  it('reports a database failure', async () => {
    const result = await checkAttachSwitch(
      {
        db: {
          $queryRawUnsafe: () =>
            Promise.reject(new Error('database is locked')),
        },
      },
      'exp',
      'acc'
    );
    expect(result).toEqual({ success: false, error: 'database is locked' });
  });
});
