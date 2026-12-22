/**
 * What attaching an accession file to an experiment would change, so the page can warn
 * before an experiment that already uses a file is switched to another one.
 */
export interface AttachSwitchCheck {
  /** The file the experiment uses now, or null when it has none. */
  currentFile: { id: string; name: string } | null;
  /** How many plants have non-deleted scans in this experiment (barcodes, any case). */
  scannedPlants: number;
  /** Scanned barcodes the new file doesn't have, ignoring case, sorted. */
  missingPlants: string[];
}
