/**
 * Reading an accession Excel file for the upload form: whether the chosen file can be
 * read at all, the workbook in it, and one sheet's header and data rows, each row
 * numbered as the spreadsheet numbers it.
 */

import * as XLSX from 'xlsx';
import type { SheetRow } from '../../types/accession-upload';
import { FIRST_DATA_ROW } from '../../utils/accession-file-rules';

/** The largest Excel file the form reads. */
export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;

const EXCEL_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
];
const EXCEL_EXTENSIONS = ['.xlsx', '.xls'];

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
        resolve({ workbook: XLSX.read(buffer, { type: 'array' }) });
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

/** A sheet's header (row 1) and every data row under it. */
export function readSheet(
  workbook: XLSX.WorkBook,
  sheetName: string
): { columns: string[]; data: SheetRow[] } {
  const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[sheetName], {
    header: 1,
  });
  if (rows.length === 0) return { columns: [], data: [] };
  return {
    columns: (rows[0] || []).map((h) => String(h ?? '')),
    data: rows.slice(1).map((row, i) => ({
      row: i + FIRST_DATA_ROW,
      cells: (row || []).map((cell) => String(cell ?? '')),
    })),
  };
}
