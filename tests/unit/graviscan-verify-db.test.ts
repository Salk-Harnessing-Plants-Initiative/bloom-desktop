// @vitest-environment node
/**
 * GraviScan QR verification writes, against a real SQLite database in a
 * temporary folder (never ~/.bloom).
 *
 * Experiments A and B share scanner S. Plate slots are per experiment, so a
 * check of A must never change B's rows.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createTestDatabase, type TestDatabase } from './helpers/test-database';
import {
  finishVerification,
  saveVerificationStatuses,
  type PlateCheckResult,
} from '../../src/main/graviscan-verify';

let tdb: TestDatabase;
let db: PrismaClient;
let A: string;
let B: string;
let S: string;

beforeEach(async () => {
  tdb = await createTestDatabase();
  db = tdb.db;
  const phenotyper = await db.phenotyper.create({
    data: { name: 'Pat', email: 'pat@x.org' },
  });
  const scanner = await db.graviScanner.create({ data: { name: 'V600 S' } });
  S = scanner.id;
  const make = (name: string) =>
    db.experiment.create({
      data: { name, species: 'Arabidopsis', experiment_type: 'graviscan' },
    });
  A = (await make('A')).id;
  B = (await make('B')).id;

  const slots: Array<[string, string, string]> = [
    [A, '00', 'Plate_1'],
    [A, '01', 'Plate_2'],
    [B, '00', 'Plate_1'],
    [B, '01', 'Plate_2'],
    [B, '03', 'Plate_4'],
  ];
  for (const [experiment_id, plate_index, plate_barcode] of slots) {
    await db.graviScanPlateAssignment.create({
      data: {
        experiment_id,
        scanner_id: S,
        plate_index,
        plate_barcode,
        verification_status: 'verified',
      },
    });
    await db.graviScan.create({
      data: {
        experiment_id,
        phenotyper_id: phenotyper.id,
        scanner_id: S,
        plate_index,
        plate_barcode,
        path: `/scans/${experiment_id}/${plate_index}.tif`,
        grid_mode: '4grid',
        resolution: 1200,
      },
    });
  }
}, 30_000);

afterEach(async () => {
  vi.restoreAllMocks();
  await tdb.close();
});

/** Every assignment and scan row, for before/after comparison. */
async function snapshot() {
  const assignments = await db.graviScanPlateAssignment.findMany({
    orderBy: [{ experiment_id: 'asc' }, { plate_index: 'asc' }],
    select: {
      experiment_id: true,
      plate_index: true,
      plate_barcode: true,
      verification_status: true,
    },
  });
  const scans = await db.graviScan.findMany({
    orderBy: [{ experiment_id: 'asc' }, { plate_index: 'asc' }],
    select: { experiment_id: true, plate_index: true, plate_barcode: true },
  });
  return { assignments, scans };
}

function rowsOf(snap: Awaited<ReturnType<typeof snapshot>>, exp: string) {
  return {
    assignments: snap.assignments.filter((r) => r.experiment_id === exp),
    scans: snap.scans.filter((r) => r.experiment_id === exp),
  };
}

function check(
  plateIndex: string,
  assignedPlateId: string,
  detectedPlateId: string | null,
  status: PlateCheckResult['status']
): PlateCheckResult {
  return {
    scannerId: S,
    plateIndex,
    assignedPlateId,
    detectedPlateId,
    status,
  };
}

async function statusOf(experimentId: string, plateIndex: string) {
  const row = await db.graviScanPlateAssignment.findUnique({
    where: {
      experiment_id_scanner_id_plate_index: {
        experiment_id: experimentId,
        scanner_id: S,
        plate_index: plateIndex,
      },
    },
  });
  return row?.verification_status;
}

describe('saveVerificationStatuses', () => {
  it("saves the status in the scanned experiment only, leaving B's rows identical", async () => {
    const before = await snapshot();

    const outcome = await saveVerificationStatuses(
      db,
      A,
      [check('01', 'Plate_2', null, 'unreadable')],
      []
    );

    expect(outcome).toEqual({ saved: true, rowsChanged: 1 });
    expect(await statusOf(A, '01')).toBe('unreadable');
    expect(rowsOf(await snapshot(), B)).toEqual(rowsOf(before, B));
  });

  it.each([
    ['undefined', undefined],
    ['an empty string', ''],
    ['a filter object', { not: 'x' }],
    ['a number', 42],
  ])('writes nothing when the experiment id is %s', async (_label, badId) => {
    const before = await snapshot();

    const outcome = await saveVerificationStatuses(
      db,
      badId,
      [check('01', 'Plate_2', null, 'unreadable')],
      []
    );

    expect(outcome).toEqual({ saved: false, rowsChanged: 0 });
    expect(await snapshot()).toEqual(before);
  });

  it('changes nothing and warns when the slot has no assignment in this experiment', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const before = await snapshot();

    const outcome = await saveVerificationStatuses(
      db,
      A,
      [check('03', 'Plate_4', null, 'unreadable')],
      []
    );

    expect(outcome).toEqual({ saved: true, rowsChanged: 0 });
    expect(await snapshot()).toEqual(before);
    expect(await statusOf(B, '03')).toBe('verified');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('no plate assignment')
    );
  });

  it('saves a swapped pair as swapped in A only, and changes no barcode', async () => {
    const before = await snapshot();
    const results = [
      check('00', 'Plate_1', 'Plate_2', 'incorrect'),
      check('01', 'Plate_2', 'Plate_1', 'incorrect'),
    ];
    const swaps = [
      {
        position1: {
          scannerId: S,
          plateIndex: '00',
          assignedPlateId: 'Plate_1',
        },
        position2: {
          scannerId: S,
          plateIndex: '01',
          assignedPlateId: 'Plate_2',
        },
      },
    ];

    await saveVerificationStatuses(db, A, results, swaps);

    const after = await snapshot();
    expect(await statusOf(A, '00')).toBe('swapped');
    expect(await statusOf(A, '01')).toBe('swapped');
    expect(rowsOf(after, B)).toEqual(rowsOf(before, B));
    expect(after.assignments.map((r) => r.plate_barcode)).toEqual(
      before.assignments.map((r) => r.plate_barcode)
    );
    expect(after.scans).toEqual(before.scans);
  });
});

describe('finishVerification', () => {
  // Plate_1 and Plate_2 were put in each other's slots. Detected ids come
  // back lowercased, as the handler produces them.
  const swappedPair = () => [
    check('00', 'Plate_1', 'plate_2', 'incorrect'),
    check('01', 'Plate_2', 'plate_1', 'incorrect'),
  ];

  it('reports a swap and saves it as swapped, without changing any barcode', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const before = await snapshot();

    const outcome = await finishVerification(db, A, swappedPair());

    expect(outcome.saved).toBe(true);
    expect(outcome.swaps).toHaveLength(1);
    expect(await statusOf(A, '00')).toBe('swapped');
    expect(await statusOf(A, '01')).toBe('swapped');
    const after = await snapshot();
    expect(after.assignments.map((r) => r.plate_barcode)).toEqual(
      before.assignments.map((r) => r.plate_barcode)
    );
    expect(after.scans).toEqual(before.scans);
    expect(rowsOf(after, B)).toEqual(rowsOf(before, B));
  });

  it('still reports the swap when there is no experiment, and writes nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const before = await snapshot();

    const outcome = await finishVerification(db, undefined, swappedPair());

    expect(outcome).toMatchObject({ saved: false });
    expect(outcome.swaps).toHaveLength(1);
    expect(await snapshot()).toEqual(before);
  });
});
