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
  hasSameDayScan,
  SAME_DAY_SCAN_MESSAGE,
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
  const experiment = await prisma.experiment.create({
    data: { name: `Canola ${n}`, species: 'Canola' },
  });
  const phenotyper = await prisma.phenotyper.create({
    data: { name: 'P', email: `p-${n}@x` },
  });
  const scan = (
    capture: string,
    over: { plant_id?: string; wave_number?: number; deleted?: boolean } = {}
  ) =>
    prisma.scan.create({
      data: {
        experiment_id: experiment.id,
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
      },
    });
  return { scan };
}

describe('hasSameDayScan (#552)', () => {
  it('finds another scan of the same plant, experiment and wave on the same UTC day', async () => {
    const { scan } = await setup();
    await scan('2026-12-11T09:00:00Z');
    const redo = await scan('2026-12-11T09:30:00Z');
    expect(await hasSameDayScan(prisma, redo)).toBe(true);
  });

  it('does not count the scan itself', async () => {
    const { scan } = await setup();
    const only = await scan('2026-12-11T09:00:00Z');
    expect(await hasSameDayScan(prisma, only)).toBe(false);
  });

  it('ignores a deleted scan, another UTC day, another wave or another plant', async () => {
    const { scan } = await setup();
    await scan('2026-12-11T09:00:00Z', { deleted: true });
    await scan('2026-12-10T23:59:59Z');
    await scan('2026-12-12T00:00:00Z');
    await scan('2026-12-11T09:00:00Z', { wave_number: 2 });
    await scan('2026-12-11T09:00:00Z', { plant_id: 'Bn9-24' });
    const target = await scan('2026-12-11T12:00:00Z');
    expect(await hasSameDayScan(prisma, target)).toBe(false);
  });

  it('counts the UTC day, as Bloom does: 23:30 and 00:30 UTC are different days', async () => {
    const { scan } = await setup();
    await scan('2026-12-11T23:30:00Z');
    const next = await scan('2026-12-12T00:30:00Z');
    expect(await hasSameDayScan(prisma, next)).toBe(false);
  });

  it('says yes when the database check fails, so a frame is never wrongly marked uploaded', async () => {
    const db = {
      scan: { findFirst: vi.fn().mockRejectedValue(new Error('locked')) },
    };
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await hasSameDayScan(db, {
      id: 's',
      plant_id: 'p',
      experiment_id: 'e',
      wave_number: 1,
      capture_date: new Date('2026-12-11T09:00:00Z'),
    });
    expect(result).toBe(true);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('has a message users can act on', () => {
    expect(SAME_DAY_SCAN_MESSAGE).toBe(
      "Bloom already has a scan of this plant from the same day, so this scan's frames weren't stored."
    );
  });
});
