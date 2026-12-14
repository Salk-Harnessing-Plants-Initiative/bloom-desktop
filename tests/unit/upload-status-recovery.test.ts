/**
 * resetStuckUploads: frames left at 'uploading' by an earlier run are set to
 * 'failed' on start-up, so they can be retried (#550).
 */
import { describe, it, expect, vi } from 'vitest';
import type { ImageStatus } from '../../src/types/database';
import { resetStuckUploads } from '../../src/main/upload-status-recovery';

function dbWith(statuses: ImageStatus[]) {
  const images = statuses.map((status, i) => ({ id: `img-${i}`, status }));
  return {
    images,
    image: {
      updateMany: vi.fn(
        async (args: {
          where: { status: ImageStatus };
          data: { status: ImageStatus };
        }) => {
          let count = 0;
          for (const image of images) {
            if (image.status === args.where.status) {
              image.status = args.data.status;
              count++;
            }
          }
          return { count };
        }
      ),
    },
  };
}

describe('resetStuckUploads (#550)', () => {
  it("sets every 'uploading' frame to 'failed' and leaves the others", async () => {
    const db = dbWith([
      'uploading',
      'pending',
      'uploaded',
      'failed',
      'uploading',
    ]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const count = await resetStuckUploads(db);

    expect(count).toBe(2);
    expect(db.images.map((i) => i.status)).toEqual([
      'failed',
      'pending',
      'uploaded',
      'failed',
      'failed',
    ]);
    expect(log).toHaveBeenCalledWith(
      '[Upload] Reset 2 images left at uploading'
    );
    log.mockRestore();
  });

  it('changes nothing and logs nothing when no frame is stuck', async () => {
    const db = dbWith(['pending', 'uploaded']);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const count = await resetStuckUploads(db);

    expect(count).toBe(0);
    expect(db.images.map((i) => i.status)).toEqual(['pending', 'uploaded']);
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
