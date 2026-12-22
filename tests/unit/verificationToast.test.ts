import { describe, it, expect } from 'vitest';
import { verificationToast } from '../../src/renderer/utils/verificationToast';

const swap = (a: string, b: string) => ({
  position1: { assignedPlateId: a },
  position2: { assignedPlateId: b },
});

describe('verificationToast', () => {
  it('reports swaps as not corrected and asks for a manual fix', () => {
    const toast = verificationToast({
      results: [{ status: 'incorrect' }, { status: 'incorrect' }],
      swaps: [swap('Plate_1', 'Plate_2')],
      saved: true,
    });
    expect(toast?.type).toBe('warning');
    expect(toast?.message).toContain('Plate_1 ↔ Plate_2');
    expect(toast?.message).toContain('not corrected');
    expect(toast?.message).toContain('by hand');
    expect(toast?.message).not.toMatch(/corrected automatically/);
    // Stays on screen until the operator dismisses it.
    expect(toast?.duration).toBeNull();
  });

  it('says the results were not saved when there is no experiment', () => {
    const toast = verificationToast({
      results: [{ status: 'verified' }],
      swaps: [],
      saved: false,
    });
    expect(toast).toEqual({
      type: 'warning',
      message: 'QR results were not saved: the scan session has no experiment.',
    });
  });

  it('adds the not-saved note to a swap message', () => {
    const toast = verificationToast({
      results: [],
      swaps: [swap('A', 'B')],
      saved: false,
    });
    expect(toast?.message).toContain('not corrected');
    expect(toast?.message).toContain('QR results were not saved');
  });

  it('says the QR check was not done when it failed', () => {
    const toast = verificationToast({
      success: false,
      results: [],
      swaps: [],
      saved: false,
    });
    expect(toast).toEqual({
      type: 'error',
      message: 'QR check was not done. The plates were not verified.',
    });
  });

  it('reports unreadable plates', () => {
    const toast = verificationToast({
      results: [{ status: 'verified' }, { status: 'unreadable' }],
      saved: true,
    });
    expect(toast).toEqual({
      type: 'error',
      message: '1 plate(s) could not be verified — QR code unreadable',
    });
  });

  it('reports success when every plate is verified', () => {
    const toast = verificationToast({
      results: [{ status: 'verified' }, { status: 'verified' }],
      saved: true,
    });
    expect(toast?.type).toBe('success');
  });

  it('shows nothing for an empty result with no problems', () => {
    expect(verificationToast({ results: [], saved: true })).toBeNull();
  });
});
