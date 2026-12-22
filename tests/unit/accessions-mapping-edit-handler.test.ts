/**
 * Editing a plant after upload, through db:accessions:updateMapping on a copy of the
 * migrated template database: a scanned plant's row can't change; an unscanned one's
 * barcode and accession can, within the upload rules. Also db:accessions:scannedBarcodes.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from 'vitest';
import fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEMPLATE_DB_ABSOLUTE_PATH } from './global-setup';

const { handlers, holder } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  holder: { db: null as unknown },
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
      handlers.set(channel, fn),
  },
  BrowserWindow: class {},
}));
vi.mock('../../src/main/database', () => ({
  getDatabase: () => holder.db,
}));

import { registerDatabaseHandlers } from '../../src/main/database-handlers';
import { listScannedBarcodes } from '../../src/main/accession-mapping-edit';

const privateDbPath =
  fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-accession-mapping-db-')) +
  path.sep +
  'dev.db';
fs.copyFileSync(TEMPLATE_DB_ABSOLUTE_PATH, privateDbPath);
const prisma = new PrismaClient({
  datasources: { db: { url: `file:${privateDbPath}` } },
});
holder.db = prisma;

type Result = { success: boolean; error?: string };
const edit = (id: string, data: unknown) =>
  handlers.get('db:accessions:updateMapping')!({}, id, data) as Promise<Result>;

async function clean() {
  await prisma.scan.deleteMany();
  await prisma.cylinderPlant.deleteMany();
  await prisma.cylinderWave.deleteMany();
  await prisma.experiment.deleteMany();
  await prisma.plantAccessionMappings.deleteMany();
  await prisma.accessions.deleteMany();
  await prisma.phenotyper.deleteMany();
}

/** A file with plants STL-001 (scanned, as "stl-001") and STL-002, used by one experiment. */
async function setUp(scanDeleted = false) {
  const file = await prisma.accessions.create({
    data: {
      name: 'STL_soy.xlsx',
      mappings: {
        create: [
          { plant_barcode: 'STL-001', accession_name: 'Col-0' },
          { plant_barcode: 'STL-002', accession_name: 'Ler' },
        ],
      },
    },
    include: { mappings: true },
  });
  const experiment = await prisma.experiment.create({
    data: { name: 'STL Soy', species: 'Soybean', accession_id: file.id },
  });
  const phenotyper = await prisma.phenotyper.create({
    data: { name: 'Emily', email: `emily-${file.id}@example.org` },
  });
  await prisma.scan.create({
    data: {
      experiment_id: experiment.id,
      phenotyper_id: phenotyper.id,
      scanner_name: 'SlowScanner',
      plant_id: 'stl-001',
      path: 'scans/1',
      num_frames: 72,
      exposure_time: 10000,
      gain: 100,
      brightness: 0,
      contrast: 0,
      gamma: 1,
      seconds_per_rot: 7,
      wave_number: 1,
      plant_age_days: 10,
      deleted: scanDeleted,
    },
  });
  const byBarcode = (b: string) =>
    file.mappings.find((m) => m.plant_barcode === b)!;
  return {
    file,
    scanned: byBarcode('STL-001'),
    unscanned: byBarcode('STL-002'),
  };
}

/** A scan of a plant in an experiment, by the phenotyper setUp made. */
async function addScan(
  experiment_id: string,
  plant_id: string,
  deleted = false
) {
  const phenotyper = await prisma.phenotyper.findFirstOrThrow();
  await prisma.scan.create({
    data: {
      experiment_id,
      phenotyper_id: phenotyper.id,
      scanner_name: 'SlowScanner',
      plant_id,
      path: `scans/${plant_id}`,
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

/** Another file, with an experiment of its own. */
async function otherFileExperiment() {
  const other = await prisma.accessions.create({
    data: { name: 'Other.xlsx' },
  });
  return prisma.experiment.create({
    data: { name: 'Other', species: 'Soybean', accession_id: other.id },
  });
}

beforeAll(async () => {
  await prisma.$connect();
  registerDatabaseHandlers({ markMetadataDeleted: () => undefined });
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
  fs.rmSync(path.dirname(privateDbPath), { recursive: true, force: true });
});
beforeEach(clean);

describe('db:accessions:updateMapping', () => {
  it("refuses a scanned plant's row, ignoring case, and changes nothing", async () => {
    const { scanned } = await setUp();
    const result = await edit(scanned.id, { accession_name: 'Ler' });
    expect(result).toEqual({
      success: false,
      error:
        "STL-001 has been scanned, so its row can't be changed: its scans already saved its accession.",
    });
    expect(
      (
        await prisma.plantAccessionMappings.findUnique({
          where: { id: scanned.id },
        })
      )?.accession_name
    ).toBe('Col-0');
  });

  it('lets a plant with only a deleted scan be changed', async () => {
    const { scanned } = await setUp(true);
    expect((await edit(scanned.id, { accession_name: 'Ler' })).success).toBe(
      true
    );
  });

  it("changes an unscanned plant's barcode and accession, trimmed", async () => {
    const { unscanned } = await setUp();
    expect(
      (
        await edit(unscanned.id, {
          plant_barcode: ' STL-010 ',
          accession_name: ' Cvi ',
        })
      ).success
    ).toBe(true);
    const saved = await prisma.plantAccessionMappings.findUnique({
      where: { id: unscanned.id },
    });
    expect([saved?.plant_barcode, saved?.accession_name]).toEqual([
      'STL-010',
      'Cvi',
    ]);
  });

  it('refuses a bad, blank or repeated barcode, and a blank accession', async () => {
    const { unscanned } = await setUp();
    expect(
      (await edit(unscanned.id, { plant_barcode: 'STL 010' })).error
    ).toContain('can only use letters, digits, - and _');
    expect((await edit(unscanned.id, { plant_barcode: '  ' })).error).toBe(
      "The plant barcode can't be empty."
    );
    expect((await edit(unscanned.id, { plant_barcode: 'stl-001' })).error).toBe(
      'stl-001 is already in this file.'
    );
    expect((await edit(unscanned.id, { accession_name: '' })).error).toBe(
      "The accession name can't be empty."
    );
    expect(
      (
        await prisma.plantAccessionMappings.findUnique({
          where: { id: unscanned.id },
        })
      )?.plant_barcode
    ).toBe('STL-002');
  });

  it('refuses a barcode change while it, or the new barcode, has plant dates in a wave', async () => {
    const { file, unscanned } = await setUp();
    const experiment = await prisma.experiment.findFirstOrThrow({
      where: { accession_id: file.id },
    });
    const wave = await prisma.cylinderWave.create({
      data: {
        experiment_id: experiment.id,
        wave_number: 2,
        dates_per_plant: true,
      },
    });
    const datesFor = (plant_barcode: string) =>
      prisma.cylinderPlant.create({
        data: {
          wave_id: wave.id,
          plant_barcode,
          germination_date: '2026-11-01',
          uses_wave_dates: false,
        },
      });

    await datesFor('STL-002');
    expect((await edit(unscanned.id, { plant_barcode: 'STL-010' })).error).toBe(
      "STL-002 already has dates in wave 2, so its barcode can't be changed."
    );
    // Even a change of letter case: plant dates are looked up by the exact barcode.
    expect(
      (await edit(unscanned.id, { plant_barcode: 'stl-002' })).success
    ).toBe(false);
    // Its accession can still be fixed.
    expect((await edit(unscanned.id, { accession_name: 'Cvi' })).success).toBe(
      true
    );

    await prisma.cylinderPlant.deleteMany();
    await datesFor('STL-099');
    expect((await edit(unscanned.id, { plant_barcode: 'stl-099' })).error).toBe(
      "stl-099 already has dates in wave 2, so another plant can't take that barcode."
    );
    expect(
      (
        await prisma.plantAccessionMappings.findUnique({
          where: { id: unscanned.id },
        })
      )?.plant_barcode
    ).toBe('STL-002');
  });

  it("ignores plant dates in another file's experiment", async () => {
    const { unscanned } = await setUp();
    const otherExperiment = await otherFileExperiment();
    const wave = await prisma.cylinderWave.create({
      data: {
        experiment_id: otherExperiment.id,
        wave_number: 1,
        dates_per_plant: true,
      },
    });
    await prisma.cylinderPlant.create({
      data: {
        wave_id: wave.id,
        plant_barcode: 'STL-002',
        germination_date: '2026-11-01',
        uses_wave_dates: false,
      },
    });
    expect(
      (await edit(unscanned.id, { plant_barcode: 'STL-010' })).success
    ).toBe(true);
  });

  it('refuses a barcode that already has scans in an experiment using this file', async () => {
    const { file, unscanned } = await setUp();
    const experiment = await prisma.experiment.findFirstOrThrow({
      where: { accession_id: file.id },
    });
    // A scan of a barcode that isn't in the file, e.g. from before the file was attached.
    await addScan(experiment.id, 'STL-050');
    expect((await edit(unscanned.id, { plant_barcode: 'stl-050' })).error).toBe(
      "stl-050 already has scans in an experiment using this file, so another plant can't take that barcode."
    );
  });

  it("ignores scans in another file's experiment", async () => {
    const { unscanned } = await setUp();
    const otherExperiment = await otherFileExperiment();
    await addScan(otherExperiment.id, 'STL-002');
    await addScan(otherExperiment.id, 'STL-050');
    expect(
      (await edit(unscanned.id, { plant_barcode: 'STL-050' })).success
    ).toBe(true);
  });

  it("lets an old row's accession be fixed when its barcode breaks the rules", async () => {
    const file = await prisma.accessions.create({
      data: {
        name: 'Old.xlsx',
        mappings: {
          create: [{ plant_barcode: 'PLANT 01', accession_name: 'Col-0' }],
        },
      },
      include: { mappings: true },
    });
    const [old] = file.mappings;
    expect((await edit(old.id, { accession_name: 'Ler' })).success).toBe(true);
    expect((await edit(old.id, { plant_barcode: 'PLANT 02' })).error).toContain(
      'can only use letters, digits, - and _'
    );
    expect((await edit(old.id, { plant_barcode: 'PLANT_01' })).success).toBe(
      true
    );
  });

  it('refuses malformed requests', async () => {
    expect((await edit('', { accession_name: 'x' })).success).toBe(false);
    expect((await edit('id', {})).error).toBe('Nothing to change.');
    expect((await edit('id', { plant_barcode: 5 })).success).toBe(false);
  });
});

describe('listScannedBarcodes', () => {
  it("lists a file's scanned barcodes, lowercase, without deleted scans", async () => {
    const { file } = await setUp();
    const experiment = await prisma.experiment.findFirstOrThrow({
      where: { accession_id: file.id },
    });
    await addScan(experiment.id, 'STL-002');
    await addScan(experiment.id, 'STL-003', true);
    await addScan((await otherFileExperiment()).id, 'STL-004');
    const result = await listScannedBarcodes({ db: prisma }, file.id);
    expect(result.success).toBe(true);
    expect([...(result.data ?? [])].sort()).toEqual(['stl-001', 'stl-002']);
  });
});
