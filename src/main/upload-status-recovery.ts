/**
 * Start-up recovery for CylinderScan frames left at 'uploading' (#550).
 *
 * No upload runs before the app has started, so a frame still at 'uploading'
 * means an earlier run stopped part-way. Left alone it is never retried:
 * Upload all only offers 'pending' and 'failed' frames.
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
  const uploading: ImageStatus = 'uploading';
  const failed: ImageStatus = 'failed';
  try {
    const { count } = await db.image.updateMany({
      where: { status: uploading },
      data: { status: failed },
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
