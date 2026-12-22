/**
 * Save an image's GraviScan row and its GraviImage row together, in one
 * transaction. Box backup and Bloom upload find scans through their image
 * rows, so a scan row saved without its image row would never be backed up
 * or uploaded, and nothing would repair it.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { graviscansCreate } from '../database-handlers';
import type { GraviScanCreateInput } from '../database-handlers';

export interface GraviImageRow {
  graviscan_id: string;
  path: string;
  status: 'pending';
  box_status: 'pending';
}

/** Creates the image row; replaceable in tests to simulate a failure. */
export type CreateImageRow = (
  tx: Prisma.TransactionClient,
  data: GraviImageRow
) => Promise<unknown>;

const createImageRow: CreateImageRow = (tx, data) =>
  tx.graviImage.create({ data });

/**
 * Upsert the scan row (a repeated event finds the same row) and create its
 * image row unless the same image already has one. Throws, saving nothing,
 * if either can't be saved.
 */
export async function saveScanWithImage(
  db: PrismaClient,
  scan: Partial<GraviScanCreateInput> & Record<string, unknown>,
  imagePath: string,
  createImage: CreateImageRow = createImageRow
): Promise<{ scanId: string }> {
  return db.$transaction(async (tx) => {
    const created = await graviscansCreate(tx, scan);
    const scanId = (created.data as { id?: unknown } | undefined)?.id;
    if (!created.success || typeof scanId !== 'string') {
      throw new Error(created.error ?? 'no row id returned');
    }
    const existing = await tx.graviImage.findFirst({
      where: { graviscan_id: scanId, path: imagePath },
    });
    if (!existing) {
      await createImage(tx, {
        graviscan_id: scanId,
        path: imagePath,
        status: 'pending',
        box_status: 'pending',
      });
    }
    return { scanId };
  });
}
