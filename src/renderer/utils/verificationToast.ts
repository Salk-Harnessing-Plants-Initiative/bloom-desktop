/**
 * The message shown after the post-scan QR check of a scan session.
 *
 * The QR check never corrects anything: swapped plates are reported for the
 * operator to fix by hand.
 */

export interface VerificationOutcomeForToast {
  /** False when the QR check itself failed (no results to report). */
  success?: boolean;
  results: Array<{ status: string }>;
  swaps?: Array<{
    position1: { assignedPlateId: string };
    position2: { assignedPlateId: string };
  }>;
  /** False when the results were not saved (no experiment). */
  saved?: boolean;
}

export interface VerificationToast {
  type: 'success' | 'warning' | 'error';
  message: string;
  /** Milliseconds; null keeps it on screen until dismissed. */
  duration?: number | null;
}

export function verificationToast(
  outcome: VerificationOutcomeForToast
): VerificationToast | null {
  // The check failed: say only that it was not done. The cause is in the log.
  if (outcome.success === false) {
    return {
      type: 'error',
      message: 'QR check was not done. The plates were not verified.',
    };
  }

  const swaps = outcome.swaps ?? [];
  const notSaved =
    outcome.saved === false
      ? ' QR results were not saved: the scan session has no experiment.'
      : '';

  if (swaps.length > 0) {
    const pairs = swaps
      .map(
        (s) =>
          `${s.position1.assignedPlateId} ↔ ${s.position2.assignedPlateId}`
      )
      .join(', ');
    return {
      type: 'warning',
      message:
        `${swaps.length} plate pair(s) look swapped (${pairs}) — not corrected. ` +
        `Check the plates and fix the plate assignments by hand.` +
        notSaved,
      // Swaps are not corrected, so the operator must see this: it stays
      // until dismissed.
      duration: null,
    };
  }

  if (outcome.saved === false) {
    return { type: 'warning', message: notSaved.trim() };
  }

  const unreadable = outcome.results.filter(
    (r) => r.status === 'unreadable'
  ).length;
  if (unreadable > 0) {
    return {
      type: 'error',
      message: `${unreadable} plate(s) could not be verified — QR code unreadable`,
    };
  }

  const verified = outcome.results.filter(
    (r) => r.status === 'verified'
  ).length;
  if (outcome.results.length > 0 && verified === outcome.results.length) {
    return {
      type: 'success',
      message: 'All plates verified — correct positions',
    };
  }
  return null;
}
