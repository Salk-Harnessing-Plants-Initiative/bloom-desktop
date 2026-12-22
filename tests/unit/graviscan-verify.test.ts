// @vitest-environment node
/**
 * GraviScan QR verification: status rules and swap detection.
 * (The database writes are tested in graviscan-verify-db.test.ts.)
 */

import { describe, it, expect } from 'vitest';
import {
  detectSwaps,
  plateCheckStatus,
  savedStatusFor,
  type PlateCheckResult,
} from '../../src/main/graviscan-verify';

function result(
  plateIndex: string,
  assignedPlateId: string,
  detectedPlateId: string | null,
  status: PlateCheckResult['status']
): PlateCheckResult {
  return {
    scannerId: 'S',
    plateIndex,
    assignedPlateId,
    detectedPlateId,
    status,
  };
}

describe('plateCheckStatus', () => {
  it('is needs_review when the codes disagree, whatever else', () => {
    expect(plateCheckStatus('p1', 'p1', true)).toBe('needs_review');
  });

  it('is unreadable when no code matched a plate', () => {
    expect(plateCheckStatus(null, 'p1', false)).toBe('unreadable');
  });

  it('is verified when the detected plate is the assigned one', () => {
    expect(plateCheckStatus('p1', 'p1', false)).toBe('verified');
  });

  it('is incorrect when the detected plate is another plate', () => {
    expect(plateCheckStatus('p2', 'p1', false)).toBe('incorrect');
  });

  // The handler lowercases the plate id it finds from the QR codes, while
  // assigned plate ids keep their case (the rig's are e.g. Plate_13,
  // PLATE_009). A correctly placed plate must still be verified.
  it.each([
    ['plate_13', 'Plate_13'],
    ['plate_009', 'PLATE_009'],
    ['PLATE_009', 'plate_009'],
  ])('is verified when %s matches %s apart from case', (detected, assigned) => {
    expect(plateCheckStatus(detected, assigned, false)).toBe('verified');
  });

  it('is still incorrect for a different plate in another case', () => {
    expect(plateCheckStatus('plate_14', 'Plate_13', false)).toBe('incorrect');
  });
});

describe('detectSwaps', () => {
  it('pairs two plates whose codes name each other', () => {
    const swaps = detectSwaps([
      result('00', 'p1', 'p2', 'incorrect'),
      result('01', 'p2', 'p1', 'incorrect'),
    ]);
    expect(swaps).toHaveLength(1);
    expect(swaps[0].position1).toMatchObject({
      plateIndex: '00',
      assignedPlateId: 'p1',
    });
    expect(swaps[0].position2).toMatchObject({
      plateIndex: '01',
      assignedPlateId: 'p2',
    });
  });

  it('pairs them when the detected ids are lowercase and the assigned ones are not', () => {
    const swaps = detectSwaps([
      result('00', 'Plate_13', 'plate_14', 'incorrect'),
      result('01', 'Plate_14', 'plate_13', 'incorrect'),
    ]);
    expect(swaps).toHaveLength(1);
    expect(swaps[0].position1.assignedPlateId).toBe('Plate_13');
    expect(swaps[0].position2.assignedPlateId).toBe('Plate_14');
  });

  it('does not pair a wrong plate with no partner', () => {
    expect(
      detectSwaps([
        result('00', 'p1', 'p3', 'incorrect'),
        result('01', 'p2', 'p2', 'verified'),
      ])
    ).toEqual([]);
  });
});

describe('savedStatusFor', () => {
  const swapPair = [
    result('00', 'p1', 'p2', 'incorrect'),
    result('01', 'p2', 'p1', 'incorrect'),
  ];
  const swaps = detectSwaps(swapPair);

  it('saves an incorrect plate in a detected swap as swapped', () => {
    expect(savedStatusFor(swapPair[0], swaps)).toBe('swapped');
  });

  it('saves any other incorrect plate as unreadable', () => {
    expect(savedStatusFor(result('02', 'p3', 'p9', 'incorrect'), swaps)).toBe(
      'unreadable'
    );
  });

  it('saves every other status as it is', () => {
    for (const status of [
      'verified',
      'unreadable',
      'needs_review',
      'duplicate_qr',
      'skipped',
    ] as const) {
      expect(savedStatusFor(result('03', 'p4', null, status), swaps)).toBe(
        status
      );
    }
  });
});
