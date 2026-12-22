// @vitest-environment node
/**
 * scansDelete refuses a scan that is already in Bloom (#555): deleting only marks it
 * deleted on the station, and Bloom keeps it. Runs on a copy of the migrated template
 * database.
 */
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEMPLATE_DB_ABSOLUTE_PATH } from './global-setup';
import { scansDelete } from '../../src/main/database-handlers';
import { SCAN_IN_BLOOM_DELETE_MESSAGE } from '../../src/utils/scan-in-bloom';

const privateDbPath =
  fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-delete-in-bloom-db-')) +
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
async function seedScan(frames: string[]) {
  n += 1;
  const experiment = await prisma.experiment.create({
    data: { name: `Canola ${n}`, species: 'Canola' },
  });
  const phenotyper = await prisma.phenotyper.create({
    data: { name: 'P', email: `p-${n}@x` },
  });
  return prisma.scan.create({
    data: {
      experiment_id: experiment.id,
      phenotyper_id: phenotyper.id,
      scanner_name: 'SlowScanner',
      plant_id: 'Bn9-23',
      path: `/scans/s-${n}`,
      num_frames: frames.length,
      exposure_time: 10000,
      gain: 0,
      brightness: 0,
      contrast: 0,
      gamma: 1,
      seconds_per_rot: 7,
      wave_number: 1,
      plant_age_days: 7,
      images: {
        create: frames.map((status, i) => ({
          frame_number: i + 1,
          path: `/scans/s-${n}/${i + 1}.png`,
          status,
        })),
      },
    },
  });
}

async function isDeleted(id: string) {
  const scan = await prisma.scan.findUniqueOrThrow({ where: { id } });
  return scan.deleted;
}

describe('scansDelete refuses a scan already in Bloom (#555)', () => {
  it.each([
    ['an uploaded frame', ['uploaded', 'pending']],
    ['an uploading frame', ['uploading', 'failed']],
  ])(
    'does not delete a scan with %s, and leaves metadata.json alone',
    async (_label, frames) => {
      const scan = await seedScan(frames);
      const markMetadataDeleted = vi.fn();

      const result = await scansDelete(
        prisma,
        scan.id,
        '/scans',
        markMetadataDeleted
      );

      expect(result).toEqual({
        success: false,
        error: SCAN_IN_BLOOM_DELETE_MESSAGE,
      });
      expect(await isDeleted(scan.id)).toBe(false);
      expect(markMetadataDeleted).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['all frames pending or failed', ['pending', 'failed', 'pending']],
    ['no frames', []],
  ])('deletes a scan with %s, as before', async (_label, frames) => {
    const scan = await seedScan(frames);
    const markMetadataDeleted = vi.fn();

    const result = await scansDelete(
      prisma,
      scan.id,
      '/scans',
      markMetadataDeleted
    );

    expect(result.success).toBe(true);
    expect(await isDeleted(scan.id)).toBe(true);
    expect(markMetadataDeleted).toHaveBeenCalledWith(scan.path);
  });
});
