/**
 * Reading an accession Excel file for the upload form: which files are refused, and
 * how a sheet becomes its header and numbered data rows.
 */
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  excelFileProblem,
  MAX_FILE_SIZE_BYTES,
  readSheet,
  readWorkbook,
} from '../../src/renderer/utils/accession-workbook';

const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function workbookOf(rows: unknown[][]) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Plants');
  return wb;
}

describe('excelFileProblem', () => {
  it('accepts an Excel file by its type or its name', () => {
    expect(
      excelFileProblem(new File(['x'], 'a.xlsx', { type: '' }))
    ).toBeNull();
    expect(excelFileProblem(new File(['x'], 'a.XLS', { type: '' }))).toBeNull();
    expect(
      excelFileProblem(new File(['x'], 'a', { type: XLSX_TYPE }))
    ).toBeNull();
  });

  it('refuses other files', () => {
    expect(
      excelFileProblem(new File(['x'], 'a.csv', { type: 'text/csv' }))
    ).toBe('Only Excel files (.xlsx, .xls) are accepted');
  });

  it('refuses a file over 15 MB', () => {
    const file = new File(['x'], 'big.xlsx', { type: XLSX_TYPE });
    Object.defineProperty(file, 'size', { value: MAX_FILE_SIZE_BYTES + 1 });
    expect(excelFileProblem(file)).toMatch(/exceeds 15MB/);
  });
});

describe('readSheet', () => {
  it('gives the header, and every data row numbered as the spreadsheet does', () => {
    const wb = workbookOf([
      ['Barcode', 'Line'],
      ['P-2', 'Col-0'],
      [],
      ['P-4', 7],
    ]);
    expect(readSheet(wb, 'Plants')).toEqual({
      columns: ['Barcode', 'Line'],
      data: [
        { row: 2, cells: ['P-2', 'Col-0'] },
        { row: 3, cells: [] },
        { row: 4, cells: ['P-4', '7'] },
      ],
    });
  });

  it('gives nothing for an empty sheet', () => {
    expect(readSheet(workbookOf([]), 'Plants')).toEqual({
      columns: [],
      data: [],
    });
  });
});

describe('readWorkbook', () => {
  it('reads the workbook in an Excel file', async () => {
    const bytes = XLSX.write(workbookOf([['Barcode'], ['P-2']]), {
      type: 'array',
      bookType: 'xlsx',
    });
    const read = await readWorkbook(
      new File([bytes], 'a.xlsx', { type: XLSX_TYPE })
    );
    expect('workbook' in read && read.workbook.SheetNames).toEqual(['Plants']);
  });
});
