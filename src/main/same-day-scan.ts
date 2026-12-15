/**
 * Bloom keeps one scan per plant per day (#552, #553). `insert_image_v3_0` gets the
 * scan date as a `date`, which is the UTC day of the capture time Bloom Desktop
 * sends. When a frame's row in Bloom is already done, Bloom answers "already done"
 * (no id, no error). That is true for a frame cut off after it finished, but also
 * for a second scan of the same plant that day, whose frames Bloom never stored.
 * This tells the two apart from the station's own database. Scans of the plant
 * taken on another station can't be seen from here (#553).
 */

import { capturedMsSql } from './capture-date-sql';

/** Shown when Bloom kept another scan of the plant from the same day. */
export const SAME_DAY_SCAN_MESSAGE =
  "Bloom already has a scan of this plant from the same day, so this scan's frames weren't stored.";

/** Shown when that other scan was deleted here: Bloom still has it. */
export const DELETED_SAME_DAY_SCAN_MESSAGE =
  "Bloom still has the scan of this plant you deleted from the same day, so this scan's frames weren't stored. Ask an admin to correct it in Bloom, then retry.";

/** Shown when the station's database couldn't be checked. */
export const SAME_DAY_CHECK_FAILED_MESSAGE =
  "Bloom says this frame is already stored, but the app couldn't check for another scan of this plant from the same day, so it wasn't marked uploaded. Retry the upload.";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * - `none`: no other scan of the plant that day; Bloom's "already done" is this scan's own frame.
 * - `live`: another scan of the plant that day, not deleted.
 * - `deleted`: another scan of the plant that day, deleted here but still in Bloom.
 * - `unknown`: the check failed.
 */
export type SameDayScanResult = 'none' | 'live' | 'deleted' | 'unknown';

export interface SameDayScan {
  id: string;
  plant_id: string;
  experiment_id: string;
  wave_number: number;
  capture_date: Date;
}

export interface SameDayScanDbLike {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
}

/**
 * Bloom matches an experiment by name and species, not by the station's id, so two
 * station experiments with the same name and species are one experiment in Bloom.
 * Capture dates are compared in ms, so pilot scans (dates stored as text) match too.
 * A live scan is reported before a deleted one. A deleted scan counts only if some
 * frame left the station (any status but `pending`): one deleted before it was ever
 * uploaded can't be the scan Bloom has.
 */
const SAME_DAY_SCAN_SQL = `
SELECT s."deleted" AS "deleted"
FROM "Scan" s
JOIN "Experiment" e ON e."id" = s."experiment_id"
JOIN "Experiment" mine ON mine."id" = ?
WHERE s."id" <> ?
  AND s."plant_id" = ?
  AND s."wave_number" = ?
  AND e."name" = mine."name"
  AND e."species" = mine."species"
  AND ${capturedMsSql()} >= ?
  AND ${capturedMsSql()} < ?
  AND (s."deleted" = 0 OR EXISTS (
    SELECT 1 FROM "Image" i
    WHERE i."scan_id" = s."id" AND i."status" <> 'pending'))
ORDER BY s."deleted" ASC
LIMIT 1`;

/** Whether another scan of the same plant, experiment and wave was captured on the same UTC day. */
export async function findSameDayScan(
  db: SameDayScanDbLike,
  scan: SameDayScan
): Promise<SameDayScanResult> {
  const t = scan.capture_date.getTime();
  const dayStart = t - (t % DAY_MS);
  try {
    const rows = await db.$queryRawUnsafe<{ deleted: unknown }[]>(
      SAME_DAY_SCAN_SQL,
      scan.experiment_id,
      scan.id,
      scan.plant_id,
      scan.wave_number,
      dayStart,
      dayStart + DAY_MS
    );
    if (rows.length === 0) return 'none';
    return Number(rows[0].deleted) ? 'deleted' : 'live';
  } catch (error) {
    console.error(
      '[Upload] Could not check for another scan from the same day:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    return 'unknown';
  }
}

/** The reason a frame Bloom calls "already done" stays failed, or null if it is in Bloom. */
export function sameDayFailureMessage(
  result: SameDayScanResult
): string | null {
  switch (result) {
    case 'live':
      return SAME_DAY_SCAN_MESSAGE;
    case 'deleted':
      return DELETED_SAME_DAY_SCAN_MESSAGE;
    case 'unknown':
      return SAME_DAY_CHECK_FAILED_MESSAGE;
    case 'none':
      return null;
  }
}
