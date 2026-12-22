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
  if (detectedPlateId === assignedPlateId) return 'verified';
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
        other.detectedPlateId === result.assignedPlateId &&
        result.detectedPlateId === other.assignedPlateId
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

/** Saves each result's status on its plate assignment. */
export async function saveVerificationStatuses(
  db: Db,
  _experimentId: unknown,
  results: PlateCheckResult[],
  swaps: DetectedSwap[]
): Promise<void> {
  for (const result of results) {
    try {
      await db.graviScanPlateAssignment.updateMany({
        where: {
          scanner_id: result.scannerId,
          plate_index: result.plateIndex,
        },
        data: { verification_status: savedStatusFor(result, swaps) },
      });
    } catch (dbErr) {
      console.error(
        '[GraviScan:VERIFY] Failed to update verification_status:',
        dbErr
      );
    }
  }
}
