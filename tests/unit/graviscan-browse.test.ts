// @vitest-environment node
/**
 * Tests for GraviScan Browse Scans queries, against a real SQLite
 * database.
 *
 * The list is waves, newest first, read from scan sessions. An experiment's
 * page gets a header without its scan or image rows, and its images one page
 * of 10 at a time. No query may return an experiment's scan or image rows to
 * describe it.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import {
  appStyleStatements,
  createTestDatabase,
  type TestDatabase,
} from './helpers/test-database';
import {
  browseWaves,
  getExperimentDetail,
  listExperimentImages,
} from '../../src/main/graviscan-browse';
import {
  BROWSE_WAVES_PAGE_SIZE,
  EXPERIMENT_IMAGES_PAGE_SIZE,
} from '../../src/types/graviscan';

let tdb: TestDatabase;
let db: PrismaClient;
let ids: { phenotyper: string; phenotyper2: string; scientist: string };
let seq = 0;

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date('2026-12-01T12:00:00Z').getTime();

beforeEach(async () => {
  tdb = await createTestDatabase();
  db = tdb.db;
  seq = 0;
  const [p1, p2, s1] = await Promise.all([
    db.phenotyper.create({ data: { name: 'Pat', email: 'pat@x.org' } }),
    db.phenotyper.create({ data: { name: 'Quinn', email: 'quinn@x.org' } }),
    db.scientist.create({ data: { name: 'Dr Lee', email: 'lee@x.org' } }),
  ]);
  ids = { phenotyper: p1.id, phenotyper2: p2.id, scientist: s1.id };
}, 30_000);

afterEach(async () => {
  await tdb.close();
});

async function addExperiment(
  name: string,
  opts: { scientist?: boolean; accession?: string } = {}
) {
  const accession = opts.accession
    ? await db.accessions.create({ data: { name: opts.accession } })
    : null;
  return db.experiment.create({
    data: {
      name,
      species: 'Arabidopsis',
      experiment_type: 'graviscan',
      scientist_id: opts.scientist === false ? null : ids.scientist,
      accession_id: accession?.id ?? null,
    },
  });
}

async function addScanner(name: string, displayName: string | null = null) {
  return db.graviScanner.create({
    data: { name, display_name: displayName },
  });
}

/**
 * A session of `scans` scans in `wave`, started at `startedAt`, each scan with
 * one image. Scans go round the given scanners and 4 plates per cycle.
 */
async function addSession(
  experimentId: string,
  opts: {
    wave: number;
    startedAt: number;
    cycles?: number;
    scans?: number;
    scanners?: { id: string; slot: number | null }[];
    phenotyper?: string;
    deleted?: boolean;
    imageName?: (slot: number | null, i: number) => string;
  }
) {
  const session = await db.graviScanSession.create({
    data: {
      experiment_id: experimentId,
      phenotyper_id: opts.phenotyper ?? ids.phenotyper,
      scan_mode: (opts.cycles ?? 1) > 1 ? 'continuous' : 'single',
      total_cycles: opts.cycles ?? 1,
      started_at: new Date(opts.startedAt),
    },
  });
  const scanners = opts.scanners ?? [];
  const count = opts.scans ?? 0;
  for (let i = 0; i < count; i++) {
    const scanner = scanners[i % scanners.length];
    const n = ++seq;
    const file =
      opts.imageName?.(scanner.slot, n) ??
      `/data/exp/img_${scanner.slot !== null ? `S${scanner.slot}_` : ''}${String(n).padStart(5, '0')}.tif`;
    await db.graviScan.create({
      data: {
        experiment_id: experimentId,
        phenotyper_id: opts.phenotyper ?? ids.phenotyper,
        scanner_id: scanner.id,
        session_id: session.id,
        wave_number: opts.wave,
        cycle_number: Math.floor(i / (scanners.length * 4)) + 1,
        plate_index: String(Math.floor(i / scanners.length) % 4).padStart(
          2,
          '0'
        ),
        path: file,
        grid_mode: '4grid',
        resolution: 1200,
        capture_date: new Date(opts.startedAt + i * 1000),
        deleted: opts.deleted ?? false,
        images: { create: { path: file } },
      },
    });
  }
  return session;
}

describe('browseWaves', () => {
  it('pages are 10 waves', () => {
    expect(BROWSE_WAVES_PAGE_SIZE).toBe(10);
  });

  it('lists one row per wave, newest first, 10 per page', async () => {
    const scanner = await addScanner('Epson');
    const sc = [{ id: scanner.id, slot: 1 }];
    for (let e = 0; e < 12; e++) {
      const exp = await addExperiment(`Exp${String(e).padStart(2, '0')}`);
      await addSession(exp.id, {
        wave: e,
        startedAt: T0 + e * DAY,
        scans: 1,
        scanners: sc,
      });
    }

    const first = await browseWaves(db);
    const second = await browseWaves(db, { page: 1 });

    expect(first.total).toBe(12);
    expect(first.page).toBe(0);
    expect(first.waves.map((w) => w.experimentName)).toEqual(
      Array.from(
        { length: 10 },
        (_, i) => `Exp${String(11 - i).padStart(2, '0')}`
      )
    );
    expect(second.page).toBe(1);
    expect(second.waves.map((w) => w.experimentName)).toEqual([
      'Exp01',
      'Exp00',
    ]);
  });

  it('returns the last page for a page past the end, and the first for a bad page', async () => {
    const scanner = await addScanner('Epson');
    const exp = await addExperiment('Exp');
    for (let w = 0; w < 12; w++) {
      await addSession(exp.id, {
        wave: w,
        startedAt: T0 + w * DAY,
        scans: 1,
        scanners: [{ id: scanner.id, slot: 1 }],
      });
    }

    expect((await browseWaves(db, { page: 7 })).page).toBe(1);
    expect((await browseWaves(db, { page: -1 })).page).toBe(0);
    expect((await browseWaves(db, { page: 1.5 })).page).toBe(0);
  });

  it('shows a wave with two sessions once, at its newest session', async () => {
    const scanner = await addScanner('Epson');
    const sc = [{ id: scanner.id, slot: 1 }];
    const a = await addExperiment('A');
    const b = await addExperiment('B');
    await addSession(a.id, { wave: 2, startedAt: T0, scans: 1, scanners: sc });
    await addSession(b.id, {
      wave: 0,
      startedAt: T0 + DAY,
      scans: 1,
      scanners: sc,
    });
    await addSession(a.id, {
      wave: 2,
      startedAt: T0 + 2 * DAY,
      scans: 1,
      scanners: sc,
    });

    const result = await browseWaves(db);

    expect(result.total).toBe(2);
    expect(result.waves.map((w) => [w.experimentName, w.waveNumber])).toEqual([
      ['A', 2],
      ['B', 0],
    ]);
    expect(result.waves[0].lastScannedAt).toBe(
      new Date(T0 + 2 * DAY).toISOString()
    );
  });

  it('leaves out sessions with no scans, or only deleted scans', async () => {
    const scanner = await addScanner('Epson');
    const sc = [{ id: scanner.id, slot: 1 }];
    const exp = await addExperiment('Exp');
    await addSession(exp.id, {
      wave: 0,
      startedAt: T0,
      scans: 1,
      scanners: sc,
    });
    await addSession(exp.id, { wave: 1, startedAt: T0 + DAY, scans: 0 });
    await addSession(exp.id, {
      wave: 2,
      startedAt: T0 + 2 * DAY,
      scans: 2,
      scanners: sc,
      deleted: true,
    });

    const result = await browseWaves(db);

    expect(result.waves.map((w) => w.waveNumber)).toEqual([0]);
  });

  it('returns only the wave fields, never scan or image rows', async () => {
    const scanner = await addScanner('Epson');
    const exp = await addExperiment('NoScientist', { scientist: false });
    await addSession(exp.id, {
      wave: 3,
      startedAt: T0,
      scans: 8,
      scanners: [{ id: scanner.id, slot: 1 }],
    });

    const result = await browseWaves(db);

    expect(result.waves).toEqual([
      {
        experimentId: exp.id,
        experimentName: 'NoScientist',
        scientistName: null,
        waveNumber: 3,
        lastScannedAt: new Date(T0).toISOString(),
        needsReview: false,
      },
    ]);
  });

  it('flags every wave of an experiment with a plate that needs review, and only that', async () => {
    const scanner = await addScanner('Epson');
    const flagged = await addExperiment('Flagged');
    const unreadable = await addExperiment('Unreadable');
    const clean = await addExperiment('Clean');
    for (const [i, exp] of [flagged, unreadable, clean].entries()) {
      for (const wave of [1, 2]) {
        await addSession(exp.id, {
          wave,
          startedAt: T0 + i * DAY + wave,
          scans: 1,
          scanners: [{ id: scanner.id, slot: 1 }],
        });
      }
    }
    const plates: Array<[string, string, string]> = [
      [flagged.id, '00', 'verified'],
      [flagged.id, '01', 'needs_review'],
      [unreadable.id, '00', 'unreadable'],
      [clean.id, '00', 'verified'],
    ];
    for (const [experimentId, plate, status] of plates) {
      await db.graviScanPlateAssignment.create({
        data: {
          experiment_id: experimentId,
          scanner_id: scanner.id,
          plate_index: plate,
          verification_status: status,
        },
      });
    }

    const result = await browseWaves(db);

    const flags = result.waves.map(
      (w) => `${w.experimentName} ${w.waveNumber}: ${w.needsReview}`
    );
    expect(flags.sort()).toEqual([
      'Clean 1: false',
      'Clean 2: false',
      'Flagged 1: true',
      'Flagged 2: true',
      'Unreadable 1: false',
      'Unreadable 2: false',
    ]);
  });

  it('names the scientist', async () => {
    const scanner = await addScanner('Epson');
    const exp = await addExperiment('Exp');
    await addSession(exp.id, {
      wave: 0,
      startedAt: T0,
      scans: 1,
      scanners: [{ id: scanner.id, slot: 1 }],
    });

    expect((await browseWaves(db)).waves[0].scientistName).toBe('Dr Lee');
  });

  it('searches by experiment name, ignoring case, and by accession name', async () => {
    const scanner = await addScanner('Epson');
    const sc = [{ id: scanner.id, slot: 1 }];
    const max = await addExperiment('MaxTrial2', { accession: 'Col-0 set' });
    const other = await addExperiment('Rice_Gravity', {
      accession: 'Nipponbare',
    });
    await addSession(max.id, {
      wave: 0,
      startedAt: T0,
      scans: 1,
      scanners: sc,
    });
    await addSession(max.id, {
      wave: 1,
      startedAt: T0 + DAY,
      scans: 1,
      scanners: sc,
    });
    await addSession(other.id, {
      wave: 0,
      startedAt: T0 + 2 * DAY,
      scans: 1,
      scanners: sc,
    });

    const byName = await browseWaves(db, {
      filters: { experimentName: 'max' },
    });
    const byAccession = await browseWaves(db, {
      filters: { accession: 'nippon' },
    });

    expect(byName.waves.map((w) => [w.experimentName, w.waveNumber])).toEqual([
      ['MaxTrial2', 1],
      ['MaxTrial2', 0],
    ]);
    expect(byName.total).toBe(2);
    expect(byAccession.waves.map((w) => w.experimentName)).toEqual([
      'Rice_Gravity',
    ]);
  });

  it('filters by the days sessions started', async () => {
    const scanner = await addScanner('Epson');
    const sc = [{ id: scanner.id, slot: 1 }];
    const exp = await addExperiment('Exp');
    await addSession(exp.id, {
      wave: 0,
      startedAt: T0 - 3 * DAY,
      scans: 1,
      scanners: sc,
    });
    await addSession(exp.id, {
      wave: 1,
      startedAt: T0,
      scans: 1,
      scanners: sc,
    });
    await addSession(exp.id, {
      wave: 2,
      startedAt: T0 + 3 * DAY,
      scans: 1,
      scanners: sc,
    });

    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const result = await browseWaves(db, {
      filters: { dateFrom: day(T0 - DAY), dateTo: day(T0 + DAY) },
    });

    expect(result.waves.map((w) => w.waveNumber)).toEqual([1]);
  });

  it('reads the days in the station time zone (the rig is on Pacific time)', async () => {
    const savedTz = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      const scanner = await addScanner('Epson');
      const sc = [{ id: scanner.id, slot: 1 }];
      const exp = await addExperiment('Exp');
      // Start times in UTC. Pacific is UTC-8 in December.
      const starts = [
        ['2026-12-18T04:00:00Z', 1], // Dec 17, 20:00 Pacific
        ['2026-12-18T08:30:00Z', 2], // Dec 18, 00:30 Pacific
        ['2026-12-19T07:30:00Z', 3], // Dec 18, 23:30 Pacific
        ['2026-12-19T08:30:00Z', 4], // Dec 19, 00:30 Pacific
      ] as const;
      for (const [iso, wave] of starts) {
        await addSession(exp.id, {
          wave,
          startedAt: new Date(iso).getTime(),
          scans: 1,
          scanners: sc,
        });
      }

      const result = await browseWaves(db, {
        filters: { dateFrom: '2026-12-18', dateTo: '2026-12-18' },
      });

      expect(result.waves.map((w) => w.waveNumber)).toEqual([3, 2]);
    } finally {
      if (savedTz === undefined) delete process.env.TZ;
      else process.env.TZ = savedTz;
    }
  });

  it('rejects a date that is not YYYY-MM-DD', async () => {
    await expect(
      browseWaves(db, { filters: { dateFrom: '18/12/2026' } })
    ).rejects.toThrow('Invalid dateFrom format');
    await expect(
      browseWaves(db, { filters: { dateTo: 'tomorrow' } })
    ).rejects.toThrow('Invalid dateTo format');
  });
});

describe('getExperimentDetail', () => {
  it('returns null for an unknown experiment', async () => {
    expect(await getExperimentDetail(db, 'missing')).toBeNull();
  });

  it('returns the header from the experiment and its sessions, without scans', async () => {
    const left = await addScanner('Epson A', 'Left');
    const plain = await addScanner('Epson B');
    const slotted = await addScanner('Epson C', 'Right');
    const exp = await addExperiment('GA-Root', { accession: 'Col-0 set' });
    await addSession(exp.id, {
      wave: 2,
      startedAt: T0,
      cycles: 106,
      scans: 3,
      scanners: [
        { id: left.id, slot: null },
        { id: plain.id, slot: null },
        { id: slotted.id, slot: 4 },
      ],
    });
    await addSession(exp.id, {
      wave: 0,
      startedAt: T0 + DAY,
      cycles: 96,
      scans: 1,
      scanners: [{ id: slotted.id, slot: 4 }],
      phenotyper: ids.phenotyper2,
    });
    await addSession(exp.id, {
      wave: 2,
      startedAt: T0 + 2 * DAY,
      cycles: 1,
      scans: 1,
      scanners: [{ id: slotted.id, slot: 4 }],
    });
    // Stopped before its first image: not shown.
    await addSession(exp.id, { wave: 9, startedAt: T0 + 3 * DAY, cycles: 50 });
    await db.graviScanPlateAssignment.create({
      data: {
        experiment_id: exp.id,
        scanner_id: left.id,
        plate_index: '00',
        verification_status: 'needs_review',
      },
    });

    const detail = await getExperimentDetail(db, exp.id);

    expect(detail).toEqual({
      id: exp.id,
      name: 'GA-Root',
      species: 'Arabidopsis',
      scientistName: 'Dr Lee',
      accessionName: 'Col-0 set',
      phenotypers: ['Pat', 'Quinn'],
      waves: [
        { waveNumber: 0, cycles: [96] },
        { waveNumber: 2, cycles: [106, 1] },
      ],
      scanners: [
        { id: plain.id, name: 'Epson B' },
        { id: left.id, name: 'Left' },
        { id: slotted.id, name: 'Scanner 4' },
      ],
      verificationStatusMap: { [`${left.id}:00`]: 'needs_review' },
    });
  });
});

describe('listExperimentImages', () => {
  async function seedImages(waves: number[], perWave: number) {
    const s1 = await addScanner('Epson 1');
    const s2 = await addScanner('Epson 2');
    const exp = await addExperiment('Exp');
    for (const [i, wave] of waves.entries()) {
      await addSession(exp.id, {
        wave,
        startedAt: T0 + i * DAY,
        cycles: 3,
        scans: perWave,
        scanners: [
          { id: s1.id, slot: 1 },
          { id: s2.id, slot: 2 },
        ],
      });
    }
    // Expected order: cycle, scanner, plate, image id.
    const all = await db.graviImage.findMany({
      include: { graviScan: true },
    });
    all.sort(
      (a, b) =>
        (a.graviScan.cycle_number ?? 0) - (b.graviScan.cycle_number ?? 0) ||
        cmp(a.graviScan.scanner_id, b.graviScan.scanner_id) ||
        cmp(a.graviScan.plate_index, b.graviScan.plate_index) ||
        cmp(a.id, b.id)
    );
    return { exp, s1, s2, all };
  }

  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

  it('pages are 10 images', () => {
    expect(EXPERIMENT_IMAGES_PAGE_SIZE).toBe(10);
  });

  it('returns 10 images per page in cycle, scanner, plate order, with the total', async () => {
    const { exp, all } = await seedImages([0], 24);

    const pages = await Promise.all(
      [0, 1, 2].map((page) =>
        listExperimentImages(db, { experimentId: exp.id, page })
      )
    );

    expect(pages.map((p) => p.total)).toEqual([24, 24, 24]);
    expect(pages.map((p) => p.images.length)).toEqual([10, 10, 4]);
    expect(pages.flatMap((p) => p.images.map((i) => i.id))).toEqual(
      all.map((i) => i.id)
    );
  });

  it('returns each row with the fields the table uses', async () => {
    const { exp, all } = await seedImages([1], 1);

    const [row] = (await listExperimentImages(db, { experimentId: exp.id }))
      .images;
    const scan = all[0].graviScan;

    expect(row).toEqual({
      id: all[0].id,
      path: all[0].path,
      filename: all[0].path.split('/').pop(),
      status: 'pending',
      scannerId: scan.scanner_id,
      plateIndex: scan.plate_index,
      plateBarcode: null,
      captureDate: scan.capture_date.toISOString(),
      waveNumber: 1,
      cycleNumber: 1,
      gridMode: '4grid',
      transplantDate: null,
      customNote: null,
    });
  });

  it('returns the last page for a page past the end', async () => {
    const { exp } = await seedImages([0], 24);

    const result = await listExperimentImages(db, {
      experimentId: exp.id,
      page: 50,
    });

    expect(result.page).toBe(2);
    expect(result.images).toHaveLength(4);
  });

  it('filters by scanner, by wave, and by both', async () => {
    const { exp, s2, all } = await seedImages([0, 1], 16);
    const ofWave = (w: number) =>
      all.filter((i) => i.graviScan.wave_number === w);

    const byScanner = await listExperimentImages(db, {
      experimentId: exp.id,
      scannerId: s2.id,
    });
    const byWave = await listExperimentImages(db, {
      experimentId: exp.id,
      waveNumber: 1,
      page: 1,
    });
    const both = await listExperimentImages(db, {
      experimentId: exp.id,
      scannerId: s2.id,
      waveNumber: 0,
    });

    expect(byScanner.total).toBe(16);
    expect(byScanner.images.every((i) => i.scannerId === s2.id)).toBe(true);
    expect(byWave.total).toBe(16);
    expect(byWave.images.map((i) => i.id)).toEqual(
      ofWave(1)
        .slice(10, 20)
        .map((i) => i.id)
    );
    expect(both.total).toBe(8);
    expect(
      both.images.every((i) => i.scannerId === s2.id && i.waveNumber === 0)
    ).toBe(true);
  });

  it('leaves out deleted scans', async () => {
    const scanner = await addScanner('Epson');
    const exp = await addExperiment('Exp');
    const sc = [{ id: scanner.id, slot: 1 }];
    await addSession(exp.id, {
      wave: 0,
      startedAt: T0,
      scans: 3,
      scanners: sc,
    });
    await addSession(exp.id, {
      wave: 0,
      startedAt: T0 + DAY,
      scans: 2,
      scanners: sc,
      deleted: true,
    });

    const result = await listExperimentImages(db, { experimentId: exp.id });

    expect(result.total).toBe(3);
  });

  it('returns only 10 rows for an experiment of 2,000 images', async () => {
    const scanner = await addScanner('Epson');
    const exp = await addExperiment('Big');
    const session = await addSession(exp.id, { wave: 0, startedAt: T0 });
    await db.graviScan.createMany({
      data: Array.from({ length: 2000 }, (_, i) => ({
        id: `scan-${String(i).padStart(5, '0')}`,
        experiment_id: exp.id,
        phenotyper_id: ids.phenotyper,
        scanner_id: scanner.id,
        session_id: session.id,
        wave_number: 0,
        cycle_number: Math.floor(i / 4) + 1,
        plate_index: String(i % 4).padStart(2, '0'),
        path: `/data/big/img_S1_${i}.tif`,
        grid_mode: '4grid',
        resolution: 1200,
      })),
    });
    await db.graviImage.createMany({
      data: Array.from({ length: 2000 }, (_, i) => ({
        graviscan_id: `scan-${String(i).padStart(5, '0')}`,
        path: `/data/big/img_S1_${i}.tif`,
      })),
    });

    const result = await listExperimentImages(db, {
      experimentId: exp.id,
      page: 150,
    });

    expect(result.total).toBe(2000);
    expect(result.images).toHaveLength(10);
    expect(result.images[0].cycleNumber).toBe(376);
  });

  it('has the index that keeps pages in order without sorting the experiment', async () => {
    const indexes = await db.$queryRaw<Array<{ name: string }>>`
      SELECT name FROM sqlite_master
      WHERE type = 'index' AND tbl_name = 'GraviScan'
    `;
    expect(indexes.map((i) => i.name)).toContain(
      'GraviScan_experiment_id_cycle_number_scanner_id_plate_index_idx'
    );

    const plan = await db.$queryRaw<Array<{ detail: string }>>`
      EXPLAIN QUERY PLAN
      SELECT i.id FROM GraviImage i JOIN GraviScan g ON g.id = i.graviscan_id
      WHERE g.experiment_id = 'x' AND g.deleted = 0
      ORDER BY g.cycle_number, g.scanner_id, g.plate_index, i.id
      LIMIT 10 OFFSET 0
    `;
    const details = plan.map((p) => p.detail).join(' | ');
    expect(details).toContain(
      'GraviScan_experiment_id_cycle_number_scanner_id_plate_index_idx'
    );
  });

  it('adds that index through its migration, split the way the app splits it', async () => {
    const name =
      'GraviScan_experiment_id_cycle_number_scanner_id_plate_index_idx';
    // The test database is built from the schema, so start without the index.
    await db.$executeRawUnsafe(`DROP INDEX "${name}"`);

    const sql = fs.readFileSync(
      path.join(
        __dirname,
        '../../prisma/migrations/20261218000000_add_graviscan_experiment_order_index/migration.sql'
      ),
      'utf-8'
    );
    const statements = appStyleStatements(sql);
    expect(statements).toHaveLength(1);
    for (const stmt of statements) await db.$executeRawUnsafe(stmt);

    const indexes = await db.$queryRaw<Array<{ name: string }>>`
      SELECT name FROM sqlite_master WHERE type = 'index' AND name = ${name}
    `;
    expect(indexes).toHaveLength(1);
  });
});
