/**
 * Reading an accession Excel file for the upload form: whether the chosen file can be
 * read at all, the workbook in it, and one sheet's header and data rows, each row
 * numbered as the spreadsheet numbers it and each cell read as Excel shows it.
 */

import * as XLSX from 'xlsx';
import type { SheetRow } from '../../types/accession-upload';

/** The largest Excel file the form reads. */
export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;

const EXCEL_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
];
const EXCEL_EXTENSIONS = ['.xlsx', '.xls'];

/** Text that is only digits, as a zero-padded barcode shows (`00124`). */
const DIGITS = /^\d+$/;

/** Why a chosen file can't be read, or null if it can. */
export function excelFileProblem(file: File): string | null {
  const name = file.name.toLowerCase();
  const isExcel =
    EXCEL_TYPES.includes(file.type) ||
    EXCEL_EXTENSIONS.some((ext) => name.endsWith(ext));
  if (!isExcel) return 'Only Excel files (.xlsx, .xls) are accepted';
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return 'File size exceeds 15MB. Please split into smaller files and upload separately.';
  }
  return null;
}

/** The workbook in a chosen file, or why it couldn't be read. */
export function readWorkbook(
  file: File
): Promise<{ workbook: XLSX.WorkBook } | { error: string }> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const buffer = e.target?.result as ArrayBuffer;
        // cellNF keeps each cell's number format, to tell `00124` from a plain 124.
        resolve({
          workbook: XLSX.read(buffer, { type: 'array', cellNF: true }),
        });
      } catch (err) {
        console.error('[AccessionUpload] Excel parsing error:', err);
        resolve({
          error: 'Failed to parse Excel file. Please check the file format.',
        });
      }
    };
    reader.onerror = () => resolve({ error: 'Failed to read file' });
    reader.readAsArrayBuffer(file);
  });
}

/**
 * A cell as Excel shows it, where that is safe. A number shown with leading zeros
 * (`00124`, format `00000`) gives that text; any other number gives all its digits as
 * before, not `124.00`, `12,345` or `1.23457E+11`. An error gives its text (`#N/A`),
 * for the checks to refuse.
 */
function cellText(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (cell.t === 'e') return cell.w ?? '';
  if (cell.t === 'n') {
    const shown = cell.w;
    return shown !== undefined && DIGITS.test(shown) && Number(shown) === cell.v
      ? shown
      : String(cell.v);
  }
  return String(cell.v);
}

/** A number read without a leading 0: if it was a barcode starting with 0, that 0 is lost. */
const lostLeadingZero = (cell: XLSX.CellObject | undefined, text: string) =>
  cell?.t === 'n' && !text.startsWith('0');

/** A row's cells from column `from` on, without the empty ones at the end. */
function trimmed(cells: string[], from: number): string[] {
  let end = cells.length;
  while (end > from && cells[end - 1] === '') end--;
  return cells.slice(from, end);
}

/**
 * A sheet's header and every data row under it. The header is the first row with any
 * value, skipping empty rows and a title above the table (a single value with an empty
 * row under it); columns left of the header are left out. Rows are
 * numbered as Excel numbers them. Numbers read without a leading 0 are marked, as a
 * barcode there may have lost its zeros.
 */
export function readSheet(
  workbook: XLSX.WorkBook,
  sheetName: string
): { columns: string[]; data: SheetRow[] } {
  const sheet = workbook.Sheets[sheetName];
  const ref = sheet?.['!ref'];
  if (!ref) return { columns: [], data: [] };
  const range = XLSX.utils.decode_range(ref);

  const rows: { cells: string[]; numbers: number[] }[] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const cells: string[] = [];
    const numbers: number[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })] as
        | XLSX.CellObject
        | undefined;
      const text = cellText(cell);
      cells.push(text);
      if (lostLeadingZero(cell, text)) numbers.push(c - range.s.c);
    }
    rows.push({ cells, numbers });
  }

  const filled = (i: number) =>
    i < rows.length && rows[i].cells.some((v) => v !== '');
  const valueCount = (i: number) =>
    rows[i].cells.filter((v) => v !== '').length;
  // A title is a single value with an empty row under it; the header is below it.
  let headerAt = rows.findIndex((_, i) => filled(i));
  while (
    headerAt !== -1 &&
    valueCount(headerAt) === 1 &&
    !filled(headerAt + 1)
  ) {
    const title = headerAt;
    headerAt = rows.findIndex((_, i) => i > title && filled(i));
  }
  if (headerAt === -1) return { columns: [], data: [] };
  const [header, ...below] = rows.slice(headerAt);
  const left = header.cells.findIndex((v) => v !== '');
  // Excel numbers rows from 1; the range starts at a 0-based row.
  const headerRow = range.s.r + headerAt + 1;

  return {
    columns: trimmed(header.cells, left),
    data: below.map(({ cells, numbers }, i) => {
      const numberColumns = numbers
        .filter((c) => c >= left)
        .map((c) => c - left);
      return {
        row: headerRow + 1 + i,
        cells: trimmed(cells, left),
        ...(numberColumns.length > 0 && { numberColumns }),
      };
    }),
  };
}

/** The rows with one cell edited; an edited cell is text now, not a number. */
export function withCellEdited(
  data: SheetRow[],
  row: number,
  col: number,
  value: string
): SheetRow[] {
  const index = data.findIndex((r) => r.row === row);
  // Clicking a cell and away commits it unchanged; that changes nothing.
  if (index === -1 || data[index].cells[col] === value) return data;
  return data.map((r, i) => {
    if (i !== index) return r;
    const cells = [...r.cells];
    cells[col] = value;
    const numberColumns = r.numberColumns?.filter((c) => c !== col);
    return numberColumns?.length
      ? { row, cells, numberColumns }
      : { row, cells };
  });
}
