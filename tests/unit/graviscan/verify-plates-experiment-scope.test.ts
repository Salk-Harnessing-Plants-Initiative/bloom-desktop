// @vitest-environment node
/**
 * verifyPlates() against a real database: checking one experiment must never
 * change another experiment's rows.
 *
 * A scanner is a long-lived device reused across experiments, so two
 * experiments can hold plate assignments and scan records for the very same
 * (scanner, plate index) slots. Experiments A and B below share every slot,
 * every plate barcode and the same accession, so any write that is not scoped
 * to the experiment being verified would hit B's rows too.
 *
 * Only the QR decoder is mocked. The database is a copy of the migrated test
 * template in its own temporary directory, so this file never touches
 * prisma/dev.db or ~/.bloom.
 */
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterAll,
} from 'vitest';

vi.mock('../../../src/main/qr-reader', () => ({
  readQrCodes: vi.fn(),
  readQrCodesBatch: vi.fn(),
}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { readQrCodesBatch } from '../../../src/main/qr-reader';
import { verifyPlates } from '../../../src/main/graviscan/verify-plates';
import { TEMPLATE_DB_ABSOLUTE_PATH } from '../global-setup';

const mockReadQrCodesBatch = vi.mocked(readQrCodesBatch);

const TMP_PREFIX = 'bloom-verify-scope-';
const WAVE = 0;

let tmpRoot: string;
let scanOutputDir: string;
let db: PrismaClient;

interface Seeded {
  experimentA: string;
  experimentB: string;
  scannerId: string;
}

/** Slot -> the plate assigned to it, and which QR codes its image will show. */
const SLOTS = [
  { plateIndex: '00', assigned: 'Plate_1', qrInImage: 'QR-2' }, // holds Plate_2
  { plateIndex: '01', assigned: 'Plate_2', qrInImage: 'QR-1' }, // holds Plate_1
  { plateIndex: '02', assigned: 'Plate_3', qrInImage: 'QR-3' }, // correct
];

const QR_TO_PLATE: Record<string, string> = {
  'QR-1': 'Plate_1',
  'QR-2': 'Plate_2',
  'QR-3': 'Plate_3',
};

function imagePathFor(plateIndex: string): string {
  return path.join(scanOutputDir, `S_${plateIndex}.tif`);
}

async function clearDatabase() {
  await db.graviScan.deleteMany();
  await db.graviScanPlateAssignment.deleteMany();
  await db.graviExperimentWaveMetadata.deleteMany();
  await db.graviPlateSectionMapping.deleteMany();
  await db.graviPlateAccession.deleteMany();
  await db.experiment.deleteMany();
  await db.accessions.deleteMany();
  await db.graviScanner.deleteMany();
  await db.phenotyper.deleteMany();
}

async function seed(): Promise<Seeded> {
  const accession = await db.accessions.create({
    data: { name: 'shared-accession' },
  });
  for (const [qr, plateId] of Object.entries(QR_TO_PLATE)) {
    await db.graviPlateAccession.create({
      data: {
        metadata_file_id: accession.id,
        plate_id: plateId,
        accession: 'ACC',
        sections: {
          create: { plate_section_id: `${plateId}-s1`, plant_qr: qr },
        },
      },
    });
  }

  const phenotyper = await db.phenotyper.create({
    data: { name: 'Tester', email: 'tester@example.com' },
  });
  const scanner = await db.graviScanner.create({ data: { name: 'S' } });

  const experimentIds: string[] = [];
  for (const name of ['A', 'B']) {
    const experiment = await db.experiment.create({
      data: {
        name,
        species: 'Arabidopsis',
        experiment_type: 'graviscan',
        accession_id: accession.id,
      },
    });
    experimentIds.push(experiment.id);
    await db.graviExperimentWaveMetadata.create({
      data: {
        experiment_id: experiment.id,
        wave_number: WAVE,
        accession_id: accession.id,
      },
    });
    for (const slot of SLOTS) {
      await db.graviScanPlateAssignment.create({
        data: {
          experiment_id: experiment.id,
          scanner_id: scanner.id,
          plate_index: slot.plateIndex,
          plate_barcode: slot.assigned,
          wave_number: WAVE,
        },
      });
      await db.graviScan.create({
        data: {
          experiment_id: experiment.id,
          phenotyper_id: phenotyper.id,
          scanner_id: scanner.id,
          plate_index: slot.plateIndex,
          plate_barcode: slot.assigned,
          wave_number: WAVE,
          path: imagePathFor(slot.plateIndex),
          grid_mode: '2grid',
          resolution: 1200,
        },
      });
    }
  }

  return {
    experimentA: experimentIds[0],
    experimentB: experimentIds[1],
    scannerId: scanner.id,
  };
}

/** Every assignment and scan row of one experiment (or all, if omitted). */
async function snapshot(experimentId?: string) {
  const where = experimentId ? { experiment_id: experimentId } : {};
  const assignments = await db.graviScanPlateAssignment.findMany({
    where,
    orderBy: [{ experiment_id: 'asc' }, { plate_index: 'asc' }],
    select: {
      experiment_id: true,
      plate_index: true,
      plate_barcode: true,
      previous_plate_barcode: true,
      verification_status: true,
    },
  });
  const scans = await db.graviScan.findMany({
    where,
    orderBy: [{ experiment_id: 'asc' }, { plate_index: 'asc' }],
    select: { experiment_id: true, plate_index: true, plate_barcode: true },
  });
  return { assignments, scans };
}

function platesFor(scannerId: string) {
  return SLOTS.map((slot) => ({
    scannerId,
    plateIndex: slot.plateIndex,
    imagePath: imagePathFor(slot.plateIndex),
    assignedPlateId: slot.assigned,
  }));
}

beforeAll(async () => {
  if (!fs.existsSync(TEMPLATE_DB_ABSOLUTE_PATH)) {
    throw new Error(
      `${TEMPLATE_DB_ABSOLUTE_PATH} does not exist — vitest's globalSetup ` +
        `(tests/unit/global-setup.ts) should have created it.`
    );
  }
  // realpath: on macOS os.tmpdir() is a symlink, and verifyPlates compares
  // realpaths when it checks that each image is inside scanOutputDir.
  tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), TMP_PREFIX)));
  scanOutputDir = path.join(tmpRoot, 'scans');
  fs.mkdirSync(scanOutputDir);
  for (const slot of SLOTS) {
    fs.writeFileSync(imagePathFor(slot.plateIndex), '');
  }

  const dbFile = path.join(tmpRoot, 'test.db');
  fs.copyFileSync(TEMPLATE_DB_ABSOLUTE_PATH, dbFile);
  db = new PrismaClient({ datasourceUrl: `file:${dbFile}` });
  await db.$connect();

  // Each image shows the QR codes listed for its slot in SLOTS.
  mockReadQrCodesBatch.mockImplementation(async (paths: string[]) =>
    paths.map((p) => {
      const slot = SLOTS.find((s) => imagePathFor(s.plateIndex) === p);
      return { path: p, codes: slot ? [slot.qrInImage] : [] };
    })
  );
});

afterAll(async () => {
  await db?.$disconnect();
  // Only ever remove the folder this file created under the temp directory.
  if (
    tmpRoot &&
    path.basename(tmpRoot).startsWith(TMP_PREFIX) &&
    tmpRoot.startsWith(fs.realpathSync(os.tmpdir()))
  ) {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

let seeded: Seeded;
beforeEach(async () => {
  await clearDatabase();
  seeded = await seed();
});

describe('verifyPlates keeps every write inside the experiment being verified', () => {
  it.each([
    ['without a wave number', undefined],
    ['with a wave number', WAVE],
  ])('%s: experiment B is unchanged', async (_label, waveNumber) => {
    const before = await snapshot(seeded.experimentB);

    const outcome = await verifyPlates(
      db,
      platesFor(seeded.scannerId),
      seeded.experimentA,
      scanOutputDir,
      undefined,
      waveNumber
    );

    // The run really did write to A: a status, and a swap correction.
    expect(outcome.success).toBe(true);
    expect(outcome.swaps).toHaveLength(1);
    const a = await snapshot(seeded.experimentA);
    expect(a.assignments.map((r) => r.verification_status)).toEqual([
      'swapped',
      'swapped',
      'verified',
    ]);
    expect(a.assignments.map((r) => r.plate_barcode)).toEqual([
      'Plate_2',
      'Plate_1',
      'Plate_3',
    ]);
    expect(a.scans.map((r) => r.plate_barcode)).toEqual([
      'Plate_2',
      'Plate_1',
      'Plate_3',
    ]);

    // B shares every slot and barcode, and none of its rows changed.
    expect(await snapshot(seeded.experimentB)).toEqual(before);
  });

  it.each([
    ['undefined', undefined],
    ['an empty string', ''],
    ['an empty object', {}],
    ['a Prisma filter object', { not: 'x' }],
  ])(
    'writes nothing when the experiment id is %s',
    async (_label, experimentId) => {
      const before = await snapshot();

      const outcome = await verifyPlates(
        db,
        platesFor(seeded.scannerId),
        experimentId as unknown as string,
        scanOutputDir
      );

      expect(outcome.success).toBe(false);
      expect(await snapshot()).toEqual(before);
    }
  );
});
