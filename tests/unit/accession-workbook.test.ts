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
  withCellEdited,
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
        { row: 4, cells: ['P-4', '7'], numberColumns: [1] },
      ],
    });
  });

  it('reads a formatted number as Excel shows it, keeping its leading zeros (#523)', () => {
    const wb = workbookOf([['Barcode'], ['x']]);
    wb.Sheets.Plants.A2 = { t: 'n', v: 124, z: '00000', w: '00124' };
    expect(readSheet(wb, 'Plants').data).toEqual([
      { row: 2, cells: ['00124'] },
    ]);
  });

  it('leaves a text barcode as it is, unmarked', () => {
    const wb = workbookOf([['Barcode'], ['00124']]);
    expect(readSheet(wb, 'Plants').data).toEqual([
      { row: 2, cells: ['00124'] },
    ]);
  });

  it('marks a plain number, and reads it in full (#523)', () => {
    const wb = workbookOf([
      ['Barcode', 'Line'],
      ['x', 'Col-0'],
      ['x', 'Col-0'],
    ]);
    wb.Sheets.Plants.A2 = { t: 'n', v: 124, z: 'General', w: '124' };
    wb.Sheets.Plants.A3 = {
      t: 'n',
      v: 123456789012,
      z: 'General',
      w: '1.23457E+11',
    };
    expect(readSheet(wb, 'Plants').data).toEqual([
      { row: 2, cells: ['124', 'Col-0'], numberColumns: [0] },
      { row: 3, cells: ['123456789012', 'Col-0'], numberColumns: [0] },
    ]);
  });

  describe('numbers formatted some other way read as before, not as shown', () => {
    // As they read before #523: only zero-padded digits take Excel's shown text.
    it.each([
      ['0.00', 124, '124.00', '124'],
      ['#,##0', 12345, '12,345', '12345'],
      ['@', 123456789012, '1.23457E+11', '123456789012'],
      ['m/d/yy', 45293, '1/2/24', '45293'],
      ['0', 124.6, '125', '124.6'],
    ])('format %s', (z, v, w, read) => {
      const wb = workbookOf([['Barcode'], ['x']]);
      wb.Sheets.Plants.A2 = { t: 'n', v, z, w };
      expect(readSheet(wb, 'Plants').data[0].cells).toEqual([read]);
    });
  });

  it('marks every number without a leading 0, whatever its format', () => {
    const wb = workbookOf([['Barcode'], ['x'], ['x'], ['x'], ['x']]);
    wb.Sheets.Plants.A2 = { t: 'n', v: 124, z: '0', w: '124' };
    wb.Sheets.Plants.A3 = { t: 'n', v: 124, z: '@', w: '124' };
    wb.Sheets.Plants.A4 = { t: 'n', v: 124, z: '00000', w: '00124' };
    wb.Sheets.Plants.A5 = { t: 'n', v: 0, z: 'General', w: '0' };
    expect(readSheet(wb, 'Plants').data.map((r) => r.numberColumns)).toEqual([
      [0],
      [0],
      undefined,
      undefined,
    ]);
  });

  it('reads an Excel error as Excel shows it (#523 review)', async () => {
    const wb = workbookOf([
      ['Barcode', 'Line'],
      ['P-2', 'x'],
    ]);
    wb.Sheets.Plants.B2 = { t: 'e', v: 42, w: '#N/A' };
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const read = await readWorkbook(
      new File([bytes], 'a.xlsx', { type: XLSX_TYPE })
    );
    if (!('workbook' in read)) throw new Error(read.error);
    expect(readSheet(read.workbook, 'Plants').data).toEqual([
      { row: 2, cells: ['P-2', '#N/A'] },
    ]);
  });

  it('reads a number whose format the library cannot show, without failing', async () => {
    const wb = workbookOf([['Barcode'], ['x']]);
    wb.Sheets.Plants.A2 = { t: 'n', v: 124, z: '0;0;0;0;0' };
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const read = await readWorkbook(
      new File([bytes], 'a.xlsx', { type: XLSX_TYPE })
    );
    if (!('workbook' in read)) throw new Error(read.error);
    expect(readSheet(read.workbook, 'Plants').data[0].cells).toEqual(['124']);
  });

  it('keeps leading zeros from a real .xlsx file', async () => {
    const wb = workbookOf([['Barcode'], ['x'], ['x']]);
    wb.Sheets.Plants.A2 = { t: 'n', v: 124, z: '00000' };
    wb.Sheets.Plants.A3 = { t: 'n', v: 125 };
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const read = await readWorkbook(
      new File([bytes], 'a.xlsx', { type: XLSX_TYPE })
    );
    if (!('workbook' in read)) throw new Error(read.error);
    expect(readSheet(read.workbook, 'Plants').data).toEqual([
      { row: 2, cells: ['00124'] },
      { row: 3, cells: ['125'], numberColumns: [0] },
    ]);
  });

  describe('a table that does not start at A1 (#524)', () => {
    const tableAtB3 = (ref: string) => {
      const ws = XLSX.utils.aoa_to_sheet(
        [
          ['Barcode', 'Line'],
          ['P-4', 'Col-0'],
          ['P-5', 'Ler'],
        ],
        { origin: 'B3' }
      );
      ws['!ref'] = ref;
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Plants');
      return wb;
    };
    const expected = {
      columns: ['Barcode', 'Line'],
      data: [
        { row: 4, cells: ['P-4', 'Col-0'] },
        { row: 5, cells: ['P-5', 'Ler'] },
      ],
    };

    it('numbers rows as Excel does when the range starts at the table', () => {
      expect(readSheet(tableAtB3('B3:C5'), 'Plants')).toEqual(expected);
    });

    it('skips the empty rows and columns when the range starts at A1', () => {
      expect(readSheet(tableAtB3('A1:C5'), 'Plants')).toEqual(expected);
    });

    it('skips a title above the table, taking the first row with two values', () => {
      const wb = tableAtB3('A1:C5');
      wb.Sheets.Plants.A1 = { t: 's', v: 'Plants for experiment 12' };
      expect(readSheet(wb, 'Plants')).toEqual(expected);
    });

    it('leaves out a stray value left of the header, rather than adding a blank column', () => {
      const wb = tableAtB3('A1:C5');
      wb.Sheets.Plants.A5 = { t: 's', v: 'note' };
      expect(readSheet(wb, 'Plants')).toEqual(expected);
    });

    it('marks a number barcode in the table, counting columns from the table', () => {
      const wb = tableAtB3('A1:C5');
      wb.Sheets.Plants.B4 = { t: 'n', v: 124, z: 'General', w: '124' };
      expect(readSheet(wb, 'Plants').data[0]).toEqual({
        row: 4,
        cells: ['124', 'Col-0'],
        numberColumns: [0],
      });
    });
  });

  it('keeps a header with one heading as the header, not the first plant row', () => {
    const wb = workbookOf([
      ['Barcode', ''],
      ['P-2', 'Col-0'],
      ['P-3', 'Ler'],
    ]);
    expect(readSheet(wb, 'Plants')).toEqual({
      columns: ['Barcode'],
      data: [
        { row: 2, cells: ['P-2', 'Col-0'] },
        { row: 3, cells: ['P-3', 'Ler'] },
      ],
    });
  });

  it('keeps a header whose first heading is empty as the header', () => {
    const wb = workbookOf([
      ['', 'Accession'],
      ['P-2', 'Col-0'],
    ]);
    expect(readSheet(wb, 'Plants').columns).toEqual(['Accession']);
  });

  it("takes a one-column sheet's only row with a value as its header", () => {
    const wb = workbookOf([[], ['Barcode'], ['P-3']]);
    expect(readSheet(wb, 'Plants')).toEqual({
      columns: ['Barcode'],
      data: [{ row: 3, cells: ['P-3'] }],
    });
  });

  it('gives no columns for a sheet with no values at all', () => {
    const wb = workbookOf([[]]);
    wb.Sheets.Plants['!ref'] = 'A1:C5';
    expect(readSheet(wb, 'Plants')).toEqual({ columns: [], data: [] });
  });

  it('gives nothing for an empty sheet', () => {
    expect(readSheet(workbookOf([]), 'Plants')).toEqual({
      columns: [],
      data: [],
    });
  });
});

describe('withCellEdited', () => {
  const data = [
    { row: 2, cells: ['124', '7'], numberColumns: [0, 1] },
    { row: 3, cells: ['125', 'Ler'], numberColumns: [0] },
  ];

  it('edits one cell, which is no longer marked as a number', () => {
    expect(withCellEdited(data, 2, 1, 'Col-0')).toEqual([
      { row: 2, cells: ['124', 'Col-0'], numberColumns: [0] },
      data[1],
    ]);
  });

  it('keeps the mark when the cell is left as it was', () => {
    expect(withCellEdited(data, 3, 0, '125')).toBe(data);
  });

  it('drops the mark when no number is left in the row', () => {
    expect(withCellEdited(data, 3, 0, '00125')[1]).toEqual({
      row: 3,
      cells: ['00125', 'Ler'],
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
