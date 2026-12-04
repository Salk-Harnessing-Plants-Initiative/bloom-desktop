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

/** Excel's default number format, which shows a number with no leading zeros. */
const GENERAL_FORMAT = 'General';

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

/** A number cell in Excel's default format: any leading zeros were lost on entry. */
function isPlainNumber(cell: XLSX.CellObject): boolean {
  return cell.t === 'n' && (cell.z === undefined || cell.z === GENERAL_FORMAT);
}

/**
 * A cell as Excel shows it. A number with a format such as `00000` gives its shown text
 * (`00124`); a plain number gives all its digits, not Excel's `1.23457E+11`.
 */
function cellText(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (cell.t === 'n' && !isPlainNumber(cell)) {
    return cell.w ?? XLSX.SSF.format(cell.z as XLSX.NumberFormat, cell.v);
  }
  return String(cell.v);
}

/** A row's cells from column `from` on, without the empty ones at the end. */
function trimmed(cells: string[], from: number): string[] {
  let end = cells.length;
  while (end > from && cells[end - 1] === '') end--;
  return cells.slice(from, end);
}

/**
 * A sheet's header and every data row under it. The header is the first row with any
 * value, and empty columns left of the table are skipped, so a table needn't start at
 * A1; rows are numbered as Excel numbers them. Cells that are plain numbers in Excel
 * are marked, as their barcodes may have lost leading zeros.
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
      cells.push(cellText(cell));
      if (cell && isPlainNumber(cell)) numbers.push(c - range.s.c);
    }
    rows.push({ cells, numbers });
  }

  const headerAt = rows.findIndex((row) => row.cells.some((v) => v !== ''));
  if (headerAt === -1) return { columns: [], data: [] };
  const table = rows.slice(headerAt);
  const left = table.reduce((min, row) => {
    const first = row.cells.findIndex((v) => v !== '');
    return first === -1 ? min : Math.min(min, first);
  }, Infinity);
  // Excel numbers rows from 1; the range starts at a 0-based row.
  const headerRow = range.s.r + headerAt + 1;

  return {
    columns: trimmed(table[0].cells, left),
    data: table.slice(1).map(({ cells, numbers }, i) => {
      const numberColumns = numbers.map((c) => c - left);
      return {
        row: headerRow + 1 + i,
        cells: trimmed(cells, left),
        ...(numberColumns.length > 0 && { numberColumns }),
      };
    }),
  };
}

/** The rows with one cell edited; the edited cell is text now, not a number. */
export function withCellEdited(
  data: SheetRow[],
  row: number,
  col: number,
  value: string
): SheetRow[] {
  return data.map((r) => {
    if (r.row !== row) return r;
    const cells = [...r.cells];
    cells[col] = value;
    const numberColumns = r.numberColumns?.filter((c) => c !== col);
    return numberColumns?.length
      ? { row, cells, numberColumns }
      : { row, cells };
  });
}
