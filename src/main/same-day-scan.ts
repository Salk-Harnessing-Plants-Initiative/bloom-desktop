/**
 * Bloom keeps one scan per plant per day (#552, #553). `insert_image_v3_0` gets the
 * scan date as a `date`, which is the UTC day of the capture time Bloom Desktop
 * sends. When a frame's row in Bloom is already done, Bloom answers "already done"
 * (no id, no error). That is true for a frame cut off after it finished, but also
 * for a second scan of the same plant that day, whose frames Bloom never stored.
 * This tells the two apart from the station's own database.
 */

/** Shown when Bloom kept another scan of the plant from the same day. */
export const SAME_DAY_SCAN_MESSAGE =
  "Bloom already has a scan of this plant from the same day, so this scan's frames weren't stored.";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SameDayScan {
  id: string;
  plant_id: string;
  experiment_id: string;
  wave_number: number;
  capture_date: Date;
}

export interface SameDayScanDbLike {
  scan: {
    findFirst(args: {
      where: {
        id: { not: string };
        plant_id: string;
        experiment_id: string;
        wave_number: number;
        deleted: boolean;
        capture_date: { gte: Date; lt: Date };
      };
      select: { id: true };
    }): Promise<{ id: string } | null>;
  };
}

/**
 * Whether another scan (not deleted) of the same plant, experiment and wave was
 * captured on the same UTC day. If the check fails it answers yes, so a frame is
 * never marked uploaded when Bloom may not have it.
 */
export async function hasSameDayScan(
  db: SameDayScanDbLike,
  scan: SameDayScan
): Promise<boolean> {
  const t = scan.capture_date.getTime();
  const dayStart = new Date(t - (t % DAY_MS));
  const dayEnd = new Date(dayStart.getTime() + DAY_MS);
  try {
    const other = await db.scan.findFirst({
      where: {
        id: { not: scan.id },
        plant_id: scan.plant_id,
        experiment_id: scan.experiment_id,
        wave_number: scan.wave_number,
        deleted: false,
        capture_date: { gte: dayStart, lt: dayEnd },
      },
      select: { id: true },
    });
    return other !== null;
  } catch (error) {
    console.error(
      '[Upload] Could not check for another scan from the same day:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    return true;
  }
}
