/**
 * resetStuckUploads: on start-up, every frame left at 'uploading' is set to
 * 'failed' so it can be retried (#550, #552). A retry is safe: Bloom reuses a
 * frame's row, and a frame it already has comes back as uploaded. Runs on a copy
 * of the migrated template database.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEMPLATE_DB_ABSOLUTE_PATH } from './global-setup';
import { resetStuckUploads } from '../../src/main/upload-status-recovery';

const privateDbPath =
  fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-stuck-uploads-db-')) +
  path.sep +
  'dev.db';
fs.copyFileSync(TEMPLATE_DB_ABSOLUTE_PATH, privateDbPath);
const prisma = new PrismaClient({
  datasources: { db: { url: `file:${privateDbPath}` } },
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function scanWith(accession: string | null, statuses: string[]) {
  const experiment = await prisma.experiment.create({
    data: { name: 'Canola', species: 'Canola' },
  });
  const phenotyper = await prisma.phenotyper.create({
    data: { name: 'P', email: `p-${Math.random()}@x` },
  });
  return prisma.scan.create({
    data: {
      experiment_id: experiment.id,
      phenotyper_id: phenotyper.id,
      scanner_name: 'SlowScanner',
      plant_id: 'Bn9-23',
      accession_name: accession,
      path: '/scans/s',
      num_frames: statuses.length,
      exposure_time: 10000,
      gain: 0,
      brightness: 0,
      contrast: 0,
      gamma: 1,
      seconds_per_rot: 7,
      wave_number: 1,
      plant_age_days: 7,
      images: {
        create: statuses.map((status, i) => ({
          frame_number: i + 1,
          path: `${i + 1}.png`,
          status,
        })),
      },
    },
  });
}

const statusesOf = async (scanId: string) =>
  (
    await prisma.image.findMany({
      where: { scan_id: scanId },
      orderBy: { frame_number: 'asc' },
    })
  ).map((i) => i.status);

describe('resetStuckUploads (#550, #552)', () => {
  beforeEach(async () => {
    await prisma.image.updateMany({ data: { status: 'uploaded' } });
  });

  it("sets 'uploading' frames of a scan with no accession to 'failed'", async () => {
    const none = await scanWith(null, ['uploading', 'pending', 'uploading']);
    const empty = await scanWith('', ['uploading', 'uploaded']);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const count = await resetStuckUploads(prisma);

    expect(count).toBe(3);
    expect(await statusesOf(none.id)).toEqual(['failed', 'pending', 'failed']);
    expect(await statusesOf(empty.id)).toEqual(['failed', 'uploaded']);
    expect(log).toHaveBeenCalledWith(
      '[Upload] Reset 3 images left at uploading'
    );
    log.mockRestore();
  });

  it('also resets frames of a scan with an accession (#552)', async () => {
    const scan = await scanWith('Col-0', ['uploading', 'uploaded', 'pending']);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const count = await resetStuckUploads(prisma);

    expect(count).toBe(1);
    expect(await statusesOf(scan.id)).toEqual([
      'failed',
      'uploaded',
      'pending',
    ]);
    log.mockRestore();
  });

  it('changes nothing and logs nothing when no frame is stuck', async () => {
    const scan = await scanWith('Col-0', ['pending', 'uploaded']);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const count = await resetStuckUploads(prisma);

    expect(count).toBe(0);
    expect(await statusesOf(scan.id)).toEqual(['pending', 'uploaded']);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("returns 0 and doesn't throw when the database write fails, so start-up carries on", async () => {
    const db = {
      image: { updateMany: vi.fn().mockRejectedValue(new Error('locked')) },
    };
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(resetStuckUploads(db)).resolves.toBe(0);
    expect(err).toHaveBeenCalledWith(
      '[Upload] Could not reset images left at uploading:',
      'locked'
    );
    err.mockRestore();
  });
});
