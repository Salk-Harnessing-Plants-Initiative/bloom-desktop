import type {
  DownloadImagesParams,
  DownloadImagesResult,
} from '../types/graviscan';
import type { ToastType } from './contexts/ToastContext';

export interface DownloadMessage {
  type: ToastType;
  message: string;
}

// Pulling a drive out without ejecting can lose what was just written.
const EJECT = ' Eject the drive before unplugging it.';

/** What to tell the operator about a download's result; null for nothing. */
export function downloadMessage(
  params: DownloadImagesParams,
  result: DownloadImagesResult
): DownloadMessage | null {
  const wave = `Wave ${params.waveNumber} of ${params.experimentName}`;
  const where = result.savedTo ? ` Saved to ${result.savedTo}.` : '';
  const errors = result.errors ?? [];
  if (result.reason === 'cancelled') return null; // closed the folder dialog
  if (result.reason === 'failed') {
    const sofar =
      result.copied > 0
        ? ` ${result.copied} of ${result.total} images were copied before it stopped.${where}`
        : ' No images were copied.';
    return {
      type: 'error',
      message: `${wave}: download stopped: ${errors[0]}.${sofar}`,
    };
  }
  if (result.reason) {
    // Refused before anything was written; the message says why.
    return { type: 'warning', message: errors[0] };
  }
  if (result.copied > 0 && errors.length > 0) {
    return {
      type: 'error',
      message: `${wave}: downloaded ${result.copied} of ${result.total} images; ${errors.length} could not be copied.${where}${EJECT}`,
    };
  }
  if (result.copied > 0) {
    return {
      type: 'success',
      message: `${wave}: downloaded ${result.copied} of ${result.total} images.${where}${EJECT}`,
    };
  }
  if (result.total === 0 && errors.length === 0) {
    return { type: 'info', message: `${wave}: no image files to download.` };
  }
  // Nothing copied. One line however many files failed.
  const first = errors[0] ?? 'Unknown error';
  const more =
    errors.length > 1
      ? ` (and ${errors.length - 1} more files could not be copied)`
      : '';
  return {
    type: 'error',
    message: `${wave}: download failed: ${first}${more}.`,
  };
}

/** Download one wave of an experiment's images; returns what to tell the operator. */
export async function downloadGraviscanImages(
  params: DownloadImagesParams
): Promise<DownloadMessage | null> {
  try {
    const result = await window.electron.graviscan.downloadImages(params);
    return downloadMessage(params, result);
  } catch (error) {
    return {
      type: 'error',
      message: `Wave ${params.waveNumber} of ${params.experimentName}: download failed: ${error instanceof Error ? error.message : 'Unknown error'}.`,
    };
  }
}
