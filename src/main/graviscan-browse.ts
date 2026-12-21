/**
 * Queries for GraviScan's Browse Scans pages.
 *
 * The list shows waves, read from scan sessions (one per Start Scan). An
 * experiment's page shows a header read from the experiment and its sessions,
 * and its images one page at a time. Nothing here loads all of an
 * experiment's scans or images: an experiment can hold tens of thousands.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import { loadPrismaModule } from './prisma-module';
import {
  BROWSE_WAVES_PAGE_SIZE,
  EXPERIMENT_IMAGES_PAGE_SIZE,
} from '../types/graviscan';
import type {
  BrowseWavesFilters,
  BrowseWavesResult,
  ExperimentDetailHeader,
  ExperimentImageRow,
  ExperimentImagesQuery,
  ExperimentImagesResult,
  WaveCycles,
  WaveRow,
} from '../types/graviscan';

type Db = Pick<
  PrismaClient,
  | '$queryRaw'
  | 'experiment'
  | 'graviScan'
  | 'graviScanner'
  | 'graviScanSession'
  | 'graviScanPlateAssignment'
>;

/** A whole number of 0 or more within [0, lastPage]; anything else gives 0. */
export function clampPage(page: unknown, total: number, pageSize: number) {
  const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
  return typeof page === 'number' && Number.isInteger(page) && page > 0
    ? Math.min(page, lastPage)
    : 0;
}

/**
 * SQLite raw results give DateTime columns as epoch milliseconds (number or
 * bigint); Prisma model queries give Date.
 */
function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return new Date(Number(value)).toISOString();
  if (typeof value === 'number') return new Date(value).toISOString();
  return new Date(String(value)).toISOString();
}

function toIsoOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : toIso(value);
}

function toNumberOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/**
 * The wave of each session: read from one of its scans (all scans of a
 * session share its wave), through the `session_id` index, stopping at the
 * first. Sessions with no scans are left out.
 */
async function sessionWaves(
  db: Db,
  experimentId?: string
): Promise<Map<string, number>> {
  const { sql, empty } = loadPrismaModule().Prisma;
  const rows = await db.$queryRaw<
    Array<{ id: string; wave: number | bigint | null }>
  >`
    SELECT s.id AS id,
      (SELECT g.wave_number FROM GraviScan g
        WHERE g.session_id = s.id AND g.deleted = 0
        LIMIT 1) AS wave
    FROM GraviScanSession s
    ${experimentId ? sql`WHERE s.experiment_id = ${experimentId}` : empty}
  `;
  const waves = new Map<string, number>();
  for (const row of rows) {
    if (row.wave !== null) waves.set(row.id, Number(row.wave));
  }
  return waves;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function checkDate(name: string, value: string) {
  if (!DATE_PATTERN.test(value)) {
    throw new Error(`Invalid ${name} format: "${value}". Expected YYYY-MM-DD.`);
  }
}

/**
 * The whole days from dateFrom to dateTo, in the station's local time. A bare
 * "YYYY-MM-DD" would be read as midnight UTC, a day early west of UTC, so the
 * time of day is always written out.
 */
function dateRange(filters: BrowseWavesFilters) {
  if (!filters.dateFrom && !filters.dateTo) return undefined;
  const range: { gte?: Date; lte?: Date } = {};
  if (filters.dateFrom) {
    checkDate('dateFrom', filters.dateFrom);
    range.gte = new Date(`${filters.dateFrom}T00:00:00`);
  }
  if (filters.dateTo) {
    checkDate('dateTo', filters.dateTo);
    range.lte = new Date(`${filters.dateTo}T23:59:59.999`);
  }
  return range;
}

/**
 * One page of waves, newest first. A wave is one (experiment, wave number)
 * pair; its time is the start of its newest session.
 */
export async function browseWaves(
  db: Db,
  params: { page?: number; filters?: BrowseWavesFilters } = {}
): Promise<BrowseWavesResult> {
  const filters = params.filters ?? {};
  const experimentWhere: Prisma.ExperimentWhereInput = {};
  if (filters.experimentName) {
    experimentWhere.name = { contains: filters.experimentName };
  }
  if (filters.accession) {
    experimentWhere.accession = { name: { contains: filters.accession } };
  }

  const [sessions, waves] = await Promise.all([
    db.graviScanSession.findMany({
      where: {
        experiment: experimentWhere,
        started_at: dateRange(filters),
      },
      select: {
        id: true,
        experiment_id: true,
        started_at: true,
        experiment: {
          select: { name: true, scientist: { select: { name: true } } },
        },
      },
    }),
    sessionWaves(db),
  ]);

  const rows = new Map<string, WaveRow & { time: number }>();
  for (const session of sessions) {
    const waveNumber = waves.get(session.id);
    if (waveNumber === undefined) continue;
    const key = `${session.experiment_id}\u0000${waveNumber}`;
    const time = session.started_at.getTime();
    const existing = rows.get(key);
    if (existing && existing.time >= time) continue;
    rows.set(key, {
      experimentId: session.experiment_id,
      experimentName: session.experiment.name,
      scientistName: session.experiment.scientist?.name ?? null,
      waveNumber,
      lastScannedAt: session.started_at.toISOString(),
      needsReview: false,
      time,
    });
  }

  const sorted = [...rows.values()].sort(
    (a, b) =>
      b.time - a.time ||
      a.experimentName.localeCompare(b.experimentName) ||
      b.waveNumber - a.waveNumber
  );
  const total = sorted.length;
  const page = clampPage(params.page, total, BROWSE_WAVES_PAGE_SIZE);
  const start = page * BROWSE_WAVES_PAGE_SIZE;
  const pageRows = sorted.slice(start, start + BROWSE_WAVES_PAGE_SIZE);
  const flagged = await experimentsNeedingReview(
    db,
    pageRows.map((row) => row.experimentId)
  );

  return {
    waves: pageRows.map((row) => ({
      experimentId: row.experimentId,
      experimentName: row.experimentName,
      scientistName: row.scientistName,
      waveNumber: row.waveNumber,
      lastScannedAt: row.lastScannedAt,
      needsReview: flagged.has(row.experimentId),
    })),
    total,
    page,
  };
}

/**
 * Which of these experiments have a plate whose QR check needs review. Reads
 * plate assignments (one row per plate), never scans or images.
 */
async function experimentsNeedingReview(
  db: Db,
  experimentIds: string[]
): Promise<Set<string>> {
  if (experimentIds.length === 0) return new Set();
  const rows = await db.graviScanPlateAssignment.findMany({
    where: {
      experiment_id: { in: [...new Set(experimentIds)] },
      verification_status: 'needs_review',
    },
    select: { experiment_id: true },
    distinct: ['experiment_id'],
  });
  return new Set(rows.map((row) => row.experiment_id));
}

/** "Scanner N" from `_S<N>_` in a file name, as the image paths are named. */
function slotLabel(path: string | undefined): string | null {
  const match = path?.match(/_S(\d+)_/);
  return match ? `Scanner ${match[1]}` : null;
}

/**
 * An experiment's page header: details, phenotypers, waves with their set
 * cycles, scanners and plate verification, without its scan or image rows.
 * Returns null when the experiment doesn't exist.
 */
export async function getExperimentDetail(
  db: Db,
  experimentId: string
): Promise<ExperimentDetailHeader | null> {
  const experiment = await db.experiment.findUnique({
    where: { id: experimentId },
    select: {
      id: true,
      name: true,
      species: true,
      scientist: { select: { name: true } },
      accession: { select: { name: true } },
      graviscanSessions: {
        select: {
          id: true,
          total_cycles: true,
          phenotyper: { select: { name: true } },
        },
        orderBy: { started_at: 'asc' },
      },
      graviscanPlateAssignments: {
        select: {
          scanner_id: true,
          plate_index: true,
          verification_status: true,
        },
      },
    },
  });
  if (!experiment) return null;

  const [waves, scannerGroups] = await Promise.all([
    sessionWaves(db, experimentId),
    db.graviScan.groupBy({
      by: ['scanner_id'],
      where: { experiment_id: experimentId, deleted: false },
    }),
  ]);

  const phenotypers: string[] = [];
  const cyclesByWave = new Map<number, number[]>();
  for (const session of experiment.graviscanSessions) {
    const waveNumber = waves.get(session.id);
    if (waveNumber === undefined) continue;
    if (!phenotypers.includes(session.phenotyper.name)) {
      phenotypers.push(session.phenotyper.name);
    }
    const cycles = cyclesByWave.get(waveNumber) ?? [];
    cycles.push(session.total_cycles ?? 1);
    cyclesByWave.set(waveNumber, cycles);
  }
  const waveCycles: WaveCycles[] = [...cyclesByWave.entries()]
    .sort(([a], [b]) => a - b)
    .map(([waveNumber, cycles]) => ({ waveNumber, cycles }));

  const scannerIds = scannerGroups.map((g) => g.scanner_id);
  const [scannerRows, firstScans] = await Promise.all([
    db.graviScanner.findMany({
      where: { id: { in: scannerIds } },
      select: { id: true, name: true, display_name: true },
    }),
    Promise.all(
      scannerIds.map((scannerId) =>
        db.graviScan.findFirst({
          where: {
            experiment_id: experimentId,
            scanner_id: scannerId,
            deleted: false,
          },
          select: {
            scanner_id: true,
            path: true,
            images: { select: { path: true }, take: 1 },
          },
        })
      )
    ),
  ]);
  const scannerById = new Map(scannerRows.map((s) => [s.id, s]));
  const scanners = scannerIds
    .map((id, i) => {
      const scan = firstScans[i];
      const scanner = scannerById.get(id);
      return {
        id,
        name:
          slotLabel(scan?.images[0]?.path ?? scan?.path) ??
          scanner?.display_name ??
          scanner?.name ??
          'Unknown',
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const verificationStatusMap: Record<string, string> = {};
  for (const pa of experiment.graviscanPlateAssignments) {
    verificationStatusMap[`${pa.scanner_id}:${pa.plate_index}`] =
      pa.verification_status;
  }

  return {
    id: experiment.id,
    name: experiment.name,
    species: experiment.species,
    scientistName: experiment.scientist?.name ?? null,
    accessionName: experiment.accession?.name ?? null,
    phenotypers,
    waves: waveCycles,
    scanners,
    verificationStatusMap,
  };
}

interface ImageRowRaw {
  id: string;
  path: string;
  status: string;
  scanner_id: string;
  plate_index: string;
  plate_barcode: string | null;
  capture_date: unknown;
  wave_number: number | bigint;
  cycle_number: number | bigint | null;
  grid_mode: string;
  transplant_date: unknown;
  custom_note: string | null;
}

/**
 * One page of an experiment's images in cycle, scanner, plate order, with the
 * scanner and wave filters applied, and the number of matching images.
 */
export async function listExperimentImages(
  db: Db,
  query: ExperimentImagesQuery
): Promise<ExperimentImagesResult> {
  const { sql, empty } = loadPrismaModule().Prisma;
  const where = sql`
    g.experiment_id = ${query.experimentId}
    AND g.deleted = 0
    ${query.scannerId ? sql`AND g.scanner_id = ${query.scannerId}` : empty}
    ${
      query.waveNumber !== undefined && query.waveNumber !== null
        ? sql`AND g.wave_number = ${query.waveNumber}`
        : empty
    }
  `;

  const [{ count }] = await db.$queryRaw<Array<{ count: number | bigint }>>`
    SELECT COUNT(*) AS count
    FROM GraviImage i JOIN GraviScan g ON g.id = i.graviscan_id
    WHERE ${where}
  `;
  const total = Number(count);
  const page = clampPage(query.page, total, EXPERIMENT_IMAGES_PAGE_SIZE);

  const rows = await db.$queryRaw<ImageRowRaw[]>`
    SELECT i.id, i.path, i.status,
      g.scanner_id, g.plate_index, g.plate_barcode, g.capture_date,
      g.wave_number, g.cycle_number, g.grid_mode, g.transplant_date,
      g.custom_note
    FROM GraviImage i JOIN GraviScan g ON g.id = i.graviscan_id
    WHERE ${where}
    ORDER BY g.cycle_number, g.scanner_id, g.plate_index, i.id
    LIMIT ${EXPERIMENT_IMAGES_PAGE_SIZE}
    OFFSET ${page * EXPERIMENT_IMAGES_PAGE_SIZE}
  `;

  const images: ExperimentImageRow[] = rows.map((r) => ({
    id: r.id,
    path: r.path,
    filename: r.path.split(/[\\/]/).pop() || r.path,
    status: r.status,
    scannerId: r.scanner_id,
    plateIndex: r.plate_index,
    plateBarcode: r.plate_barcode,
    captureDate: toIso(r.capture_date),
    waveNumber: Number(r.wave_number),
    cycleNumber: toNumberOrNull(r.cycle_number),
    gridMode: r.grid_mode,
    transplantDate: toIsoOrNull(r.transplant_date),
    customNote: r.custom_note,
  }));

  return { images, total, page };
}
