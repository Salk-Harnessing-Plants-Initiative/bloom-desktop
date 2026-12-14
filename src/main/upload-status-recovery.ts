/**
 * Start-up recovery for CylinderScan frames left at 'uploading' (#550).
 *
 * No upload runs before the app has started, so a frame still at 'uploading'
 * means an earlier run stopped part-way. Left alone it is never retried:
 * Upload all only offers 'pending' and 'failed' frames.
 *
 * Only frames of scans with no accession are reset. Bloom refused those before
 * storing anything, so sending them again is safe. A frame of any other scan may
 * already be in Bloom (the app quit mid-upload), and sending it again would store
 * it twice, so it is left for a person to check.
 */
import type { ImageStatus } from '../types/database';

export interface StuckUploadsWhere {
  status: ImageStatus;
  scan: { OR: { accession_name: string | null }[] };
}

export interface StuckUploadsDbLike {
  image: {
    updateMany(args: {
      where: StuckUploadsWhere;
      data: { status: ImageStatus };
    }): Promise<{ count: number }>;
  };
}

/** Set frames at 'uploading' of scans with no accession to 'failed'. Returns how many changed. */
export async function resetStuckUploads(
  db: StuckUploadsDbLike
): Promise<number> {
  try {
    const { count } = await db.image.updateMany({
      where: {
        status: 'uploading',
        scan: { OR: [{ accession_name: null }, { accession_name: '' }] },
      },
      data: { status: 'failed' },
    });
    if (count > 0) {
      console.log(`[Upload] Reset ${count} images left at uploading`);
    }
    return count;
  } catch (error) {
    console.error(
      '[Upload] Could not reset images left at uploading:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    return 0;
  }
}
