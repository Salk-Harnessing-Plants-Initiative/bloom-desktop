/**
 * GraviScan post-scan QR verification: status rules, swap detection and the
 * database write.
 *
 * Kept free of Electron imports so it can be tested against a real database.
 * The IPC handler (graviscan:verify-plates in graviscan-handlers.ts) reads the
 * QR codes and looks them up, then uses these functions.
 */

import type { PrismaClient } from '@prisma/client';

/** Result of checking one plate, before it is saved. */
export type PlateCheckStatus =
  | 'verified'
  | 'incorrect'
  | 'unreadable'
  | 'skipped'
  | 'needs_review'
  | 'duplicate_qr';

/** Status as saved on a plate assignment. */
export type SavedVerificationStatus =
  | Exclude<PlateCheckStatus, 'incorrect'>
  | 'swapped';

export interface PlatePosition {
  scannerId: string;
  plateIndex: string;
  assignedPlateId: string;
}

export interface PlateCheckResult extends PlatePosition {
  detectedPlateId: string | null;
  status: PlateCheckStatus;
}

export interface DetectedSwap {
  position1: PlatePosition;
  position2: PlatePosition;
}

type Db = Pick<PrismaClient, 'graviScanPlateAssignment'>;

/**
 * Whether two plate ids name the same plate. Case is ignored: the handler
 * lowercases the plate id it finds from the QR codes (metadata files differ
 * in case), while assigned ids keep theirs, e.g. Plate_13 or PLATE_009.
 */
export function samePlate(a: string | null, b: string | null): boolean {
  return a !== null && b !== null && a.toLowerCase() === b.toLowerCase();
}

/**
 * Status of one plate whose QR codes were read and looked up.
 * `detectedPlateId` is null when none of the codes matched a plate.
 */
export function plateCheckStatus(
  detectedPlateId: string | null,
  assignedPlateId: string,
  isInconsistent: boolean
): PlateCheckStatus {
  if (isInconsistent) {
    // QR codes map to different plates — flag for manual review
    return 'needs_review';
  }
  if (!detectedPlateId) return 'unreadable';
  if (samePlate(detectedPlateId, assignedPlateId)) return 'verified';
  return 'incorrect';
}

/**
 * Two incorrect results where each plate's QR code names the other's
 * assigned plate.
 */
export function detectSwaps(results: PlateCheckResult[]): DetectedSwap[] {
  const swaps: DetectedSwap[] = [];
  const incorrect = results.filter(
    (r) => r.status === 'incorrect' && r.detectedPlateId
  );

  for (const result of incorrect) {
    const match = incorrect.find(
      (other) =>
        other !== result &&
        samePlate(other.detectedPlateId, result.assignedPlateId) &&
        samePlate(result.detectedPlateId, other.assignedPlateId)
    );
    if (!match) continue;

    const alreadyRecorded = swaps.some(
      (s) =>
        (s.position1.assignedPlateId === result.assignedPlateId &&
          s.position2.assignedPlateId === match.assignedPlateId) ||
        (s.position1.assignedPlateId === match.assignedPlateId &&
          s.position2.assignedPlateId === result.assignedPlateId)
    );
    if (!alreadyRecorded) {
      swaps.push({
        position1: {
          scannerId: result.scannerId,
          plateIndex: result.plateIndex,
          assignedPlateId: result.assignedPlateId,
        },
        position2: {
          scannerId: match.scannerId,
          plateIndex: match.plateIndex,
          assignedPlateId: match.assignedPlateId,
        },
      });
    }
  }
  return swaps;
}

/**
 * The status saved for a result: an incorrect plate that is part of a
 * detected swap is `swapped`; any other incorrect plate is `unreadable`.
 */
export function savedStatusFor(
  result: PlateCheckResult,
  swaps: DetectedSwap[]
): SavedVerificationStatus {
  if (result.status !== 'incorrect') return result.status;
  const inSwap = swaps.some(
    (s) =>
      s.position1.assignedPlateId === result.assignedPlateId ||
      s.position2.assignedPlateId === result.assignedPlateId
  );
  return inSwap ? 'swapped' : 'unreadable';
}

/**
 * The experiment id if it is a non-empty string, otherwise undefined.
 *
 * IPC payloads are untyped. Prisma drops a `where` key whose value is
 * undefined and accepts a filter object (`{ not: 'x' }`) in place of a value,
 * so anything else could widen a query to every experiment.
 */
export function validExperimentId(experimentId: unknown): string | undefined {
  return typeof experimentId === 'string' && experimentId.length > 0
    ? experimentId
    : undefined;
}

export interface SaveOutcome {
  /** False when there was no valid experiment, so nothing was written. */
  saved: boolean;
  rowsChanged: number;
}

/**
 * Saves each result's status on its plate assignment in the experiment being
 * verified, and nowhere else. Without a valid experiment id it writes nothing:
 * plate slots are per experiment, so a write without one would change the
 * same slot in every experiment that has used it.
 */
export async function saveVerificationStatuses(
  db: Db,
  experimentId: unknown,
  results: PlateCheckResult[],
  swaps: DetectedSwap[]
): Promise<SaveOutcome> {
  const experiment = validExperimentId(experimentId);
  if (!experiment) {
    console.log(
      '[GraviScan:VERIFY] No experiment given; QR results not saved.'
    );
    return { saved: false, rowsChanged: 0 };
  }

  let rowsChanged = 0;
  for (const result of results) {
    try {
      const { count } = await db.graviScanPlateAssignment.updateMany({
        where: {
          experiment_id: experiment,
          scanner_id: result.scannerId,
          plate_index: result.plateIndex,
        },
        data: { verification_status: savedStatusFor(result, swaps) },
      });
      rowsChanged += count;
      if (count === 0) {
        console.warn(
          `[GraviScan:VERIFY] Status not saved: no plate assignment for ` +
            `${result.scannerId}:${result.plateIndex} in experiment ${experiment}`
        );
      }
    } catch (dbErr) {
      console.error(
        '[GraviScan:VERIFY] Failed to update verification_status:',
        dbErr
      );
    }
  }
  return { saved: true, rowsChanged };
}

export interface VerificationOutcome {
  swaps: DetectedSwap[];
  /** False when there was no valid experiment, so nothing was written. */
  saved: boolean;
}

/**
 * The steps after the QR codes are read: find swapped plates, report them,
 * and save each plate's status in the experiment being verified.
 *
 * A detected swap is reported, never corrected: no plate barcode is changed,
 * on plate assignments or on scan records. The operator moves the plates back
 * or changes the plate assignments by hand.
 */
export async function finishVerification(
  db: Db,
  experimentId: unknown,
  results: PlateCheckResult[]
): Promise<VerificationOutcome> {
  const swaps = detectSwaps(results);
  for (const { position1, position2 } of swaps) {
    console.warn(
      `[GraviScan:VERIFY] Plates look swapped (not corrected): ` +
        `${position1.assignedPlateId} (${position1.scannerId}:${position1.plateIndex}) ↔ ` +
        `${position2.assignedPlateId} (${position2.scannerId}:${position2.plateIndex})`
    );
  }
  const { saved } = await saveVerificationStatuses(
    db,
    experimentId,
    results,
    swaps
  );
  return { swaps, saved };
}
