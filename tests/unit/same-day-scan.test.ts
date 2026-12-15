/**
 * hasSameDayScan: Bloom keeps one scan per plant per day (UTC), so a frame of a
 * second scan that day comes back as "already done" though it isn't in Bloom
 * (#552). Runs on a copy of the migrated template database.
 */
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEMPLATE_DB_ABSOLUTE_PATH } from './global-setup';
import {
  DELETED_SAME_DAY_SCAN_MESSAGE,
  SAME_DAY_CHECK_FAILED_MESSAGE,
  SAME_DAY_SCAN_MESSAGE,
  findSameDayScan,
  sameDayFailureMessage,
} from '../../src/main/same-day-scan';

const privateDbPath =
  fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-same-day-db-')) +
  path.sep +
  'dev.db';
fs.copyFileSync(TEMPLATE_DB_ABSOLUTE_PATH, privateDbPath);
const prisma = new PrismaClient({
  datasources: { db: { url: `file:${privateDbPath}` } },
});

afterAll(async () => {
  await prisma.$disconnect();
});

let n = 0;
async function setup() {
  n += 1;
  const name = `Canola ${n}`;
  const experiment = await prisma.experiment.create({
    data: { name, species: 'Canola' },
  });
  const phenotyper = await prisma.phenotyper.create({
    data: { name: 'P', email: `p-${n}@x` },
  });
  const scan = (
    capture: string,
    over: {
      plant_id?: string;
      wave_number?: number;
      deleted?: boolean;
      experiment_id?: string;
      /** One frame per status given. */
      frames?: string[];
    } = {}
  ) =>
    prisma.scan.create({
      data: {
        experiment_id: over.experiment_id ?? experiment.id,
        phenotyper_id: phenotyper.id,
        scanner_name: 'SlowScanner',
        plant_id: over.plant_id ?? 'Bn9-23',
        accession_name: 'Bn9-2',
        path: '/scans/s',
        capture_date: new Date(capture),
        num_frames: 72,
        exposure_time: 10000,
        gain: 0,
        brightness: 0,
        contrast: 0,
        gamma: 1,
        seconds_per_rot: 7,
        wave_number: over.wave_number ?? 1,
        plant_age_days: 7,
        deleted: over.deleted ?? false,
        images: {
          create: (over.frames ?? []).map((status, i) => ({
            frame_number: i + 1,
            path: `/scans/s/${i + 1}.png`,
            status,
          })),
        },
      },
    });
  const otherExperiment = (species: string) =>
    prisma.experiment.create({ data: { name, species } });
  return { scan, otherExperiment };
}

describe('findSameDayScan (#552)', () => {
  it('finds another scan of the same plant, experiment and wave on the same UTC day', async () => {
    const { scan } = await setup();
    await scan('2026-12-11T09:00:00Z');
    const redo = await scan('2026-12-11T09:30:00Z');
    expect(await findSameDayScan(prisma, redo)).toBe('live');
  });

  it('does not count the scan itself', async () => {
    const { scan } = await setup();
    const only = await scan('2026-12-11T09:00:00Z');
    expect(await findSameDayScan(prisma, only)).toBe('none');
  });

  it('counts a scan deleted here after it was uploaded, because Bloom still has it', async () => {
    const { scan } = await setup();
    await scan('2026-12-11T09:00:00Z', {
      deleted: true,
      frames: ['uploaded', 'pending'],
    });
    const redo = await scan('2026-12-11T09:30:00Z');
    expect(await findSameDayScan(prisma, redo)).toBe('deleted');
  });

  it('counts a deleted scan with a failed frame, which may be in Bloom', async () => {
    const { scan } = await setup();
    await scan('2026-12-11T09:00:00Z', {
      deleted: true,
      frames: ['failed', 'pending'],
    });
    const redo = await scan('2026-12-11T09:30:00Z');
    expect(await findSameDayScan(prisma, redo)).toBe('deleted');
  });

  it('ignores a scan deleted before it was ever uploaded: Bloom never had it', async () => {
    const { scan } = await setup();
    await scan('2026-12-11T08:00:00Z', {
      deleted: true,
      frames: ['pending', 'pending'],
    });
    await scan('2026-12-11T08:30:00Z', { deleted: true });
    const redo = await scan('2026-12-11T09:30:00Z');
    expect(await findSameDayScan(prisma, redo)).toBe('none');
  });

  it('reports a live scan before a deleted one', async () => {
    const { scan } = await setup();
    await scan('2026-12-11T08:00:00Z', { deleted: true, frames: ['uploaded'] });
    await scan('2026-12-11T09:00:00Z');
    const redo = await scan('2026-12-11T09:30:00Z');
    expect(await findSameDayScan(prisma, redo)).toBe('live');
  });

  it('ignores another UTC day, another wave or another plant', async () => {
    const { scan } = await setup();
    await scan('2026-12-10T23:59:59Z');
    await scan('2026-12-12T00:00:00Z');
    await scan('2026-12-11T09:00:00Z', { wave_number: 2 });
    await scan('2026-12-11T09:00:00Z', { plant_id: 'Bn9-24' });
    const target = await scan('2026-12-11T12:00:00Z');
    expect(await findSameDayScan(prisma, target)).toBe('none');
  });

  it('counts the UTC day, as Bloom does: 23:30 and 00:30 UTC are different days', async () => {
    const { scan } = await setup();
    await scan('2026-12-11T23:30:00Z');
    const next = await scan('2026-12-12T00:30:00Z');
    expect(await findSameDayScan(prisma, next)).toBe('none');
  });

  it('matches the experiment by name and species, as Bloom does', async () => {
    const { scan, otherExperiment } = await setup();
    const sameInBloom = await otherExperiment('Canola');
    await scan('2026-12-11T09:00:00Z', { experiment_id: sameInBloom.id });
    const redo = await scan('2026-12-11T09:30:00Z');
    expect(await findSameDayScan(prisma, redo)).toBe('live');
  });

  it('ignores an experiment with the same name but another species', async () => {
    const { scan, otherExperiment } = await setup();
    const otherSpecies = await otherExperiment('Arabidopsis');
    await scan('2026-12-11T09:00:00Z', { experiment_id: otherSpecies.id });
    const redo = await scan('2026-12-11T09:30:00Z');
    expect(await findSameDayScan(prisma, redo)).toBe('none');
  });

  it('finds a pilot scan whose capture date is stored as text', async () => {
    const { scan } = await setup();
    const pilot = await scan('2026-12-11T09:00:00Z');
    await prisma.$executeRawUnsafe(
      'UPDATE "Scan" SET "capture_date" = ? WHERE "id" = ?',
      '2026-12-11 09:00:00',
      pilot.id
    );
    const redo = await scan('2026-12-11T09:30:00Z');
    expect(await findSameDayScan(prisma, redo)).toBe('live');
  });

  it("answers 'unknown' when the database check fails, and logs it", async () => {
    const db = {
      $queryRawUnsafe: vi.fn().mockRejectedValue(new Error('locked')),
    };
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await findSameDayScan(db, {
      id: 's',
      plant_id: 'p',
      experiment_id: 'e',
      wave_number: 1,
      capture_date: new Date('2026-12-11T09:00:00Z'),
    });
    expect(result).toBe('unknown');
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('sameDayFailureMessage (#552)', () => {
  it('keeps the frame failed with a reason unless there is no other scan', () => {
    expect(sameDayFailureMessage('none')).toBeNull();
    expect(sameDayFailureMessage('live')).toBe(SAME_DAY_SCAN_MESSAGE);
    expect(sameDayFailureMessage('deleted')).toBe(
      DELETED_SAME_DAY_SCAN_MESSAGE
    );
    expect(sameDayFailureMessage('unknown')).toBe(
      SAME_DAY_CHECK_FAILED_MESSAGE
    );
  });
});
