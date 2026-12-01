/**
 * Checks for an accession file before it's saved, shared by the upload preview (as the
 * user edits) and the main process (before anything is written):
 * - the file name uses only letters, digits, - and _, ends in .xlsx or .xls, and
 *   doesn't repeat a file already in the app (ignoring case);
 * - every plant barcode uses only letters, digits, - and _. Capture Scan cleans each
 *   typed or scanned barcode to exactly these characters, so any other barcode could
 *   never be matched by a scan;
 * - no plant barcode appears twice, ignoring case, as Capture Scan compares them;
 * - no row has a barcode without an accession name, or the reverse. Fully empty rows
 *   are ignored.
 */

/** A row as the spreadsheet numbers it (the header is row 1). */
export interface AccessionUploadRow {
  row: number;
  plant_barcode: string;
  accession_name: string;
}

export type AccessionFileProblemKind =
  | 'file-name'
  | 'duplicate-file'
  | 'barcode-characters'
  | 'duplicate-barcode'
  | 'half-filled'
  | 'no-rows';

export interface AccessionFileProblem {
  kind: AccessionFileProblemKind;
  message: string;
  /** The spreadsheet rows at fault; empty for file-level problems. */
  rows: number[];
}

/** Exactly what Capture Scan's barcode cleaning can produce. */
export const BARCODE_PATTERN = /^[A-Za-z0-9_-]+$/;
const FILE_NAME_PATTERN = /^[A-Za-z0-9_-]+\.xlsx?$/i;

/** How many row numbers a message lists before "and N more". */
export const MAX_ROWS_LISTED = 10;

/** "row 4", "rows 4 and 5", "rows 4, 5, 6 and 12 more". */
export function describeRows(rows: readonly number[]): string {
  if (rows.length === 1) return `row ${rows[0]}`;
  const shown = rows.slice(0, MAX_ROWS_LISTED);
  const more = rows.length - shown.length;
  if (more > 0) return `rows ${shown.join(', ')} and ${more} more`;
  return `rows ${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

export function fileNameProblem(
  fileName: string,
  existingNames: readonly string[]
): AccessionFileProblem | null {
  const name = fileName.trim();
  if (!FILE_NAME_PATTERN.test(name)) {
    const why = /\s/.test(name)
      ? "can't contain spaces"
      : 'can only use letters, digits, - and _';
    return {
      kind: 'file-name',
      message: `The file name "${name}" ${why}. Use letters, digits, - and _, ending in .xlsx or .xls.`,
      rows: [],
    };
  }
  const key = name.toLowerCase();
  const existing = existingNames.find((n) => n.trim().toLowerCase() === key);
  if (existing) {
    return {
      kind: 'duplicate-file',
      message: `An accession file named "${existing}" already exists. Rename this one before uploading.`,
      rows: [],
    };
  }
  return null;
}

const isEmpty = (r: AccessionUploadRow) =>
  r.plant_barcode.trim() === '' && r.accession_name.trim() === '';

/** Row problems, in a fixed order: half-filled, bad characters, duplicates. */
export function rowProblems(
  rows: readonly AccessionUploadRow[]
): AccessionFileProblem[] {
  const problems: AccessionFileProblem[] = [];
  const filled = rows.filter((r) => !isEmpty(r));

  const halfFilled = filled
    .filter(
      (r) => r.plant_barcode.trim() === '' || r.accession_name.trim() === ''
    )
    .map((r) => r.row);
  if (halfFilled.length > 0) {
    problems.push({
      kind: 'half-filled',
      message: `Each row needs both a plant barcode and an accession name: ${describeRows(halfFilled)}.`,
      rows: halfFilled,
    });
  }

  const badBarcodes = filled
    .filter((r) => {
      const barcode = r.plant_barcode.trim();
      return barcode !== '' && !BARCODE_PATTERN.test(barcode);
    })
    .map((r) => r.row);
  if (badBarcodes.length > 0) {
    problems.push({
      kind: 'barcode-characters',
      message: `Plant barcodes can only use letters, digits, - and _, or a scan could never match them: ${describeRows(badBarcodes)}.`,
      rows: badBarcodes,
    });
  }

  const byBarcode = new Map<string, number[]>();
  for (const r of filled) {
    const key = r.plant_barcode.trim().toLowerCase();
    if (key === '') continue;
    byBarcode.set(key, [...(byBarcode.get(key) ?? []), r.row]);
  }
  for (const [, rowsWithIt] of byBarcode) {
    if (rowsWithIt.length < 2) continue;
    const barcode = filled
      .find((r) => r.row === rowsWithIt[0])!
      .plant_barcode.trim();
    problems.push({
      kind: 'duplicate-barcode',
      message: `Plant barcode "${barcode}" appears more than once: ${describeRows(rowsWithIt)}.`,
      rows: rowsWithIt,
    });
  }

  if (filled.length === 0) {
    problems.push({
      kind: 'no-rows',
      message:
        'The file has no rows with both a plant barcode and an accession name.',
      rows: [],
    });
  }
  return problems;
}

/** Every problem with an upload; none means it can be saved. */
export function checkAccessionFile(upload: {
  fileName: string;
  rows: readonly AccessionUploadRow[];
  existingNames: readonly string[];
}): AccessionFileProblem[] {
  const nameProblem = fileNameProblem(upload.fileName, upload.existingNames);
  return [...(nameProblem ? [nameProblem] : []), ...rowProblems(upload.rows)];
}

/** The rows to save: trimmed, without fully empty ones. Call after a clean check. */
export function uploadableMappings(
  rows: readonly AccessionUploadRow[]
): Array<{ plant_barcode: string; accession_name: string }> {
  return rows
    .filter((r) => !isEmpty(r))
    .map((r) => ({
      plant_barcode: r.plant_barcode.trim(),
      accession_name: r.accession_name.trim(),
    }));
}
