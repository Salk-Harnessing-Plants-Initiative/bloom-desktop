import type { DownloadImagesParams } from '../types/graviscan';

/** Download one wave of an experiment's images and tell the operator how it went. */
export async function downloadGraviscanImages(
  params: DownloadImagesParams
): Promise<void> {
  const waveLabel = ` (Wave ${params.waveNumber})`;
  try {
    const result = await window.electron.graviscan.downloadImages(params);
    const where = result.savedTo ? `\nSaved to: ${result.savedTo}` : '';
    if (result.reason === 'cancelled') {
      // The operator closed the folder dialog.
    } else if (result.reason === 'failed') {
      alert(
        `Download stopped${waveLabel}: ${result.errors[0]}\n${result.copied} of ${result.total} images were copied before it stopped.${where}`
      );
    } else if (result.reason) {
      // Refused before anything was written; the message says why.
      alert(result.errors[0]);
    } else if (result.copied > 0) {
      alert(
        `Downloaded ${result.copied} of ${result.total} images${waveLabel}.${where}${result.errors?.length ? `\n${result.errors.length} files could not be copied.` : ''}`
      );
    } else if (result.total === 0 && result.errors.length === 0) {
      alert(`No image files found to download${waveLabel}.`);
    } else {
      alert(`Download failed: ${result.errors?.join(', ') || 'Unknown error'}`);
    }
  } catch (error) {
    alert(
      `Download failed: ${error instanceof Error ? error.message : 'Unknown error'}`
    );
  }
}
