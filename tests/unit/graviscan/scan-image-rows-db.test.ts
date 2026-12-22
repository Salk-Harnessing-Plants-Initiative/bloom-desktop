// @vitest-environment node
/**
 * An image's GraviScan row and its GraviImage row are saved together, on a
 * real database: if the image row can't be saved, the scan row isn't kept
 * either, so no scan is left that Box backup and Bloom upload never pick up
 * (#506 review, item 10). Runs on a copy of the migrated template database
 * in its own temporary folder.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEMPLATE_DB_ABSOLUTE_PATH } from '../global-setup';
import { saveScanWithImage } from '../../../src/main/graviscan/scan-image-rows';

const TMP_PREFIX = 'bloom-gravi-scan-image-rows-';
const tmpDir = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), TMP_PREFIX))
);
const dbPath = path.join(tmpDir, 'test.db');
fs.copyFileSync(TEMPLATE_DB_ABSOLUTE_PATH, dbPath);
const prisma = new PrismaClient({ datasourceUrl: `file:${dbPath}` });

beforeAll(() => prisma.$connect());
afterAll(async () => {
  await prisma.$disconnect();
  // Only ever remove the folder this file created under the temp directory.
  if (
    path.basename(tmpDir).startsWith(TMP_PREFIX) &&
    tmpDir.startsWith(fs.realpathSync(os.tmpdir()))
  ) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

let scan: Record<string, unknown>;
const IMAGE = path.join(tmpDir, 'Exp_wave1_st_x_et_y_cy1_Sc1_00.tif');

beforeEach(async () => {
  await prisma.graviImage.deleteMany();
  await prisma.graviScan.deleteMany();
  await prisma.graviScanSession.deleteMany();
  await prisma.graviScanner.deleteMany();
  await prisma.experiment.deleteMany();
  await prisma.phenotyper.deleteMany();
  const phenotyper = await prisma.phenotyper.create({
    data: { name: 'P', email: 'p-rows@example.org' },
  });
  const experiment = await prisma.experiment.create({
    data: { name: 'Exp', species: 'Alfalfa' },
  });
  const scanner = await prisma.graviScanner.create({ data: { name: 'S' } });
  const session = await prisma.graviScanSession.create({
    data: { experiment_id: experiment.id, phenotyper_id: phenotyper.id },
  });
  scan = {
    experiment_id: experiment.id,
    phenotyper_id: phenotyper.id,
    scanner_id: scanner.id,
    session_id: session.id,
    cycle_number: 1,
    plate_index: '00',
    path: IMAGE,
    grid_mode: '2grid',
    resolution: 600,
  };
});

describe('saveScanWithImage', () => {
  it('saves the scan row and its image row', async () => {
    const { scanId } = await saveScanWithImage(prisma, scan, IMAGE);

    expect(await prisma.graviScan.count()).toBe(1);
    expect(
      await prisma.graviImage.findMany({ where: { graviscan_id: scanId } })
    ).toEqual([
      expect.objectContaining({
        path: IMAGE,
        status: 'pending',
        box_status: 'pending',
      }),
    ]);
  });

  it('keeps one image row when the same image is saved again', async () => {
    await saveScanWithImage(prisma, scan, IMAGE);
    await saveScanWithImage(prisma, scan, IMAGE);

    expect(await prisma.graviScan.count()).toBe(1);
    expect(await prisma.graviImage.count()).toBe(1);
  });

  it("keeps no scan row when the image row can't be saved", async () => {
    await expect(
      saveScanWithImage(prisma, scan, IMAGE, async () => {
        throw new Error('disk full');
      })
    ).rejects.toThrow('disk full');

    expect(await prisma.graviScan.count()).toBe(0);
    expect(await prisma.graviImage.count()).toBe(0);
  });

  it('saves nothing, and says why, when the scan row is refused', async () => {
    await expect(
      saveScanWithImage(prisma, { ...scan, experiment_id: '' }, IMAGE)
    ).rejects.toThrow(/experiment_id/);

    expect(await prisma.graviScan.count()).toBe(0);
  });
});
