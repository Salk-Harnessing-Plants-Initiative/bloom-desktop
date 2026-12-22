/**
 * Checks for an accession file before it's saved, shared by the upload preview (as the
 * user edits) and the main process (before anything is written):
 * - the file name uses only letters, digits, - and _, ends in .xlsx or .xls, and
 *   doesn't repeat a file already in the app (ignoring case);
 * - every plant barcode uses only letters, digits, - and _. Capture Scan cleans each
 *   typed or scanned barcode to exactly these characters, so any other barcode could
 *   never be matched by a scan;
 * - no plant barcode appears twice, ignoring case, as Capture Scan compares them;
 * - no row is blank, or has only a barcode or only an accession name, so nothing is
 *   skipped without the user knowing. Blank rows are listed apart, as they can be
 *   deleted together; a half-filled row is a real plant to fix;
 * - no barcode or accession is an Excel error such as #N/A (a failed formula), which
 *   would otherwise be saved as the plant's barcode or accession.
 */

/**
 * The first data row when the header is row 1. The page sends each row's own number;
 * the main process uses this only for a row sent without one.
 */
export const FIRST_DATA_ROW = 2;

/** A row, numbered as the spreadsheet numbers it. */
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
  | 'blank-rows'
  | 'missing-accession'
  | 'missing-barcode'
  | 'barcode-excel-error'
  | 'accession-excel-error'
  | 'no-rows';

export interface AccessionFileProblem {
  kind: AccessionFileProblemKind;
  message: string;
  /** The spreadsheet rows at fault; empty for file-level problems. */
  rows: number[];
  /**
   * For row problems, the message's text after its row list, so the page can show the
   * row numbers as links: the message is `describeRows(rows, true) + after`.
   */
  after?: string;
}

/** Exactly what Capture Scan's barcode cleaning can produce. */
export const BARCODE_PATTERN = /^[A-Za-z0-9_-]+$/;
const FILE_NAME_PATTERN = /^[A-Za-z0-9_-]+\.xlsx?$/i;

/** How many row numbers a message lists before "and N more". */
export const MAX_ROWS_LISTED = 10;

/**
 * A row list in pieces: text, and the row numbers as numbers, so the page can draw
 * each number as a link. `["Rows ", 4, ", ", 5, " and ", 9]`.
 */
export function rowListParts(
  rows: readonly number[],
  capital = false
): Array<string | number> {
  const word = rows.length === 1 ? 'row' : 'rows';
  const lead = capital ? word[0].toUpperCase() + word.slice(1) : word;
  const shown = rows.slice(0, MAX_ROWS_LISTED);
  const more = rows.length - shown.length;
  const parts: Array<string | number> = [`${lead} `];
  shown.forEach((row, i) => {
    if (i > 0)
      parts.push(more === 0 && i === shown.length - 1 ? ' and ' : ', ');
    parts.push(row);
  });
  if (more > 0) parts.push(` and ${more} more`);
  return parts;
}

/** "row 4", "rows 4 and 5", "rows 4, 5, 6 and 12 more"; "Row 4" with `capital`. */
export function describeRows(rows: readonly number[], capital = false): string {
  return rowListParts(rows, capital).join('');
}

/** A row problem whose message is its rows, then `after`: "Rows 4 and 9: …". */
function rowProblem(
  kind: AccessionFileProblemKind,
  rows: number[],
  after: string
): AccessionFileProblem {
  return {
    kind,
    message: describeRows(rows, true) + after,
    rows,
    after,
  };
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

/** What Excel shows in a cell whose formula failed. */
const EXCEL_ERRORS = new Set([
  '#NULL!',
  '#DIV/0!',
  '#VALUE!',
  '#REF!',
  '#NAME?',
  '#NUM!',
  '#N/A',
  '#GETTING_DATA',
  '#SPILL!',
  '#CALC!',
  '#FIELD!',
  '#BLOCKED!',
  '#CONNECT!',
  '#BUSY!',
  '#UNKNOWN!',
  '#WTF?',
]);
const isExcelError = (value: string) => EXCEL_ERRORS.has(value.trim());
const EXCEL_ERROR_FIX = 'Fix it in Excel, or edit the cell here.';

/**
 * Row problems, in a fixed order: blank rows, missing accessions, missing barcodes,
 * Excel errors, bad characters, duplicates.
 */
export function rowProblems(
  rows: readonly AccessionUploadRow[]
): AccessionFileProblem[] {
  const problems: AccessionFileProblem[] = [];

  // Blank rows are kept apart from half-filled ones: a blank row is safe to delete,
  // a row with only a barcode or only an accession is a real plant to fix.
  const rowsWhere = (test: (r: AccessionUploadRow) => boolean) =>
    rows.filter(test).map((r) => r.row);
  const blank = rowsWhere(
    (r) => isBlank(r.plant_barcode) && isBlank(r.accession_name)
  );
  if (blank.length > 0) {
    const what = blank.length === 1 ? 'blank row' : 'blank rows';
    problems.push(rowProblem('blank-rows', blank, `: ${what}.`));
  }
  const noAccession = rowsWhere(
    (r) => !isBlank(r.plant_barcode) && isBlank(r.accession_name)
  );
  if (noAccession.length > 0) {
    problems.push(
      rowProblem('missing-accession', noAccession, ': missing accession.')
    );
  }
  const noBarcode = rowsWhere(
    (r) => isBlank(r.plant_barcode) && !isBlank(r.accession_name)
  );
  if (noBarcode.length > 0) {
    problems.push(
      rowProblem('missing-barcode', noBarcode, ': missing barcode.')
    );
  }

  const barcodeErrors = rowsWhere((r) => isExcelError(r.plant_barcode));
  if (barcodeErrors.length > 0) {
    problems.push(
      rowProblem(
        'barcode-excel-error',
        barcodeErrors,
        `: barcode is an Excel error, such as #N/A. ${EXCEL_ERROR_FIX}`
      )
    );
  }
  const accessionErrors = rowsWhere((r) => isExcelError(r.accession_name));
  if (accessionErrors.length > 0) {
    problems.push(
      rowProblem(
        'accession-excel-error',
        accessionErrors,
        `: accession is an Excel error, such as #N/A. ${EXCEL_ERROR_FIX}`
      )
    );
  }

  // An Excel error is reported above, not again as bad characters.
  const badBarcodes = rows
    .filter((r) => {
      const barcode = r.plant_barcode.trim();
      return (
        barcode !== '' &&
        !BARCODE_PATTERN.test(barcode) &&
        !isExcelError(barcode)
      );
    })
    .map((r) => r.row);
  if (badBarcodes.length > 0) {
    problems.push(
      rowProblem(
        'barcode-characters',
        badBarcodes,
        ': barcode can only use letters, digits, - and _.'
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
        `: duplicate barcode "${withIt[0].plant_barcode.trim()}".`
      )
    );
  }

  if (rows.length === 0) {
    problems.push({
      kind: 'no-rows',
      message: 'No rows to upload.',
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
