/**
 * Checks for an accession file before it's saved, shared by the upload preview (as the
 * user edits) and the main process (before anything is written):
 * - the file name uses only letters, digits, - and _, ends in .xlsx or .xls, and
 *   doesn't repeat a file already in the app (ignoring case);
 * - every plant barcode uses only letters, digits, - and _. Capture Scan cleans each
 *   typed or scanned barcode to exactly these characters, so any other barcode could
 *   never be matched by a scan;
 * - no plant barcode appears twice, ignoring case, as Capture Scan compares them;
 * - no row has an empty barcode or accession name, fully empty rows included, so
 *   nothing is skipped without the user knowing.
 */

/** Spreadsheet rows start under the header, which is row 1. */
export const FIRST_DATA_ROW = 2;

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
  | 'empty-cells'
  | 'no-rows';

export interface AccessionFileProblem {
  kind: AccessionFileProblemKind;
  message: string;
  /** The spreadsheet rows at fault; empty for file-level problems. */
  rows: number[];
  /**
   * For row problems, the message's text before and after its row list, so the page
   * can show the row numbers as links: `before + describeRows(rows) + after`, with a
   * capital "Row" when `before` is empty.
   */
  before?: string;
  after?: string;
}

/** Exactly what Capture Scan's barcode cleaning can produce. */
export const BARCODE_PATTERN = /^[A-Za-z0-9_-]+$/;
const FILE_NAME_PATTERN = /^[A-Za-z0-9_-]+\.xlsx?$/i;

/** How many row numbers a message lists before "and N more". */
export const MAX_ROWS_LISTED = 10;

/** "row 4", "rows 4 and 5", "rows 4, 5, 6 and 12 more"; "Row 4" with `capital`. */
export function describeRows(rows: readonly number[], capital = false): string {
  const word = rows.length === 1 ? 'row' : 'rows';
  const lead = capital ? word[0].toUpperCase() + word.slice(1) : word;
  if (rows.length === 1) return `${lead} ${rows[0]}`;
  const shown = rows.slice(0, MAX_ROWS_LISTED);
  const more = rows.length - shown.length;
  if (more > 0) return `${lead} ${shown.join(', ')} and ${more} more`;
  return `${lead} ${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/** A row problem whose message is `before`, the rows, then `after`. */
function rowProblem(
  kind: AccessionFileProblemKind,
  rows: number[],
  before: string,
  after: string
): AccessionFileProblem {
  const listed = describeRows(rows, before === '');
  return { kind, message: before + listed + after, rows, before, after };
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

const isBlank = (value: string) => value.trim() === '';

/** Row problems, in a fixed order: empty cells, bad characters, duplicates. */
export function rowProblems(
  rows: readonly AccessionUploadRow[]
): AccessionFileProblem[] {
  const problems: AccessionFileProblem[] = [];

  const emptyCells = rows
    .filter((r) => isBlank(r.plant_barcode) || isBlank(r.accession_name))
    .map((r) => r.row);
  if (emptyCells.length > 0) {
    const verb = emptyCells.length === 1 ? 'has' : 'have';
    problems.push(
      rowProblem(
        'empty-cells',
        emptyCells,
        '',
        ` ${verb} an empty plant barcode or accession. Fix them in Excel and upload the file again.`
      )
    );
  }

  const badBarcodes = rows
    .filter((r) => {
      const barcode = r.plant_barcode.trim();
      return barcode !== '' && !BARCODE_PATTERN.test(barcode);
    })
    .map((r) => r.row);
  if (badBarcodes.length > 0) {
    problems.push(
      rowProblem(
        'barcode-characters',
        badBarcodes,
        'Plant barcodes can only use letters, digits, - and _, or a scan could never match them: ',
        '.'
      )
    );
  }

  const byBarcode = new Map<string, AccessionUploadRow[]>();
  for (const r of rows) {
    const key = r.plant_barcode.trim().toLowerCase();
    if (key === '') continue;
    byBarcode.set(key, [...(byBarcode.get(key) ?? []), r]);
  }
  for (const [, withIt] of byBarcode) {
    if (withIt.length < 2) continue;
    problems.push(
      rowProblem(
        'duplicate-barcode',
        withIt.map((r) => r.row),
        `Plant barcode "${withIt[0].plant_barcode.trim()}" appears more than once: `,
        '.'
      )
    );
  }

  if (rows.length === 0) {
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

/** The rows to save, trimmed, each with its spreadsheet row. Call after a clean check. */
export function uploadableMappings(
  rows: readonly AccessionUploadRow[]
): AccessionUploadRow[] {
  return rows.map((r) => ({
    row: r.row,
    plant_barcode: r.plant_barcode.trim(),
    accession_name: r.accession_name.trim(),
  }));
}
