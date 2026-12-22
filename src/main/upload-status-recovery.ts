/**
 * Start-up recovery for CylinderScan frames left at 'uploading' (#550, #552).
 *
 * No upload runs before the app has started, so a frame still at 'uploading'
 * means an earlier run stopped part-way. Left alone it is never retried:
 * Upload all only offers 'pending' and 'failed' frames.
 *
 * Every such frame is set to 'failed'. Sending it again is safe: Bloom reuses the
 * frame's existing row, and a frame Bloom already finished comes back as
 * "already done", which the uploader marks 'uploaded'.
 */
import type { ImageStatus } from '../types/database';

export interface StuckUploadsDbLike {
  image: {
    updateMany(args: {
      where: { status: ImageStatus };
      data: { status: ImageStatus };
    }): Promise<{ count: number }>;
  };
}

/** Set every frame at 'uploading' to 'failed'. Returns how many changed. */
export async function resetStuckUploads(
  db: StuckUploadsDbLike
): Promise<number> {
  try {
    const { count } = await db.image.updateMany({
      where: { status: 'uploading' },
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
