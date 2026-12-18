/**
 * Download an experiment's images (one wave, or every wave when waveNumber is
 * left out) and tell the operator how it went.
 */
export async function downloadGraviscanImages(params: {
  experimentId: string;
  experimentName: string;
  waveNumber?: number;
}): Promise<void> {
  const waveLabel =
    params.waveNumber === undefined
      ? ' (all waves)'
      : ` (Wave ${params.waveNumber})`;
  try {
    const result = await window.electron.graviscan.downloadImages(params);
    const where = result.savedTo ? `\nSaved to: ${result.savedTo}` : '';
    if (result.copied > 0) {
      alert(
        `Downloaded ${result.copied} of ${result.total} images${waveLabel}.${where}${result.errors?.length ? `\n${result.errors.length} files could not be copied.` : ''}`
      );
    } else if (result.total === 0) {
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
