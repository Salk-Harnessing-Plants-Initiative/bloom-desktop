import { describe, it, expect } from 'vitest';
import {
  checkAccessionFile,
  describeRows,
  FIRST_DATA_ROW,
  fileNameProblem,
  rowProblems,
  uploadableMappings,
  type AccessionUploadRow,
} from '../../../src/utils/accession-file-rules';

const row = (
  n: number,
  plant_barcode: string,
  accession_name: string
): AccessionUploadRow => ({ row: n, plant_barcode, accession_name });

const kinds = (rows: AccessionUploadRow[]) =>
  rowProblems(rows).map((p) => p.kind);

describe('describeRows', () => {
  it('lists rows, up to 10, then how many more', () => {
    expect(describeRows([4])).toBe('row 4');
    expect(describeRows([4, 5])).toBe('rows 4 and 5');
    expect(describeRows([4, 5, 9])).toBe('rows 4, 5 and 9');
    expect(describeRows([...Array(13)].map((_, i) => i + 2))).toBe(
      'rows 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 and 3 more'
    );
  });

  it('can start with a capital', () => {
    expect(describeRows([4], true)).toBe('Row 4');
    expect(describeRows([4, 5], true)).toBe('Rows 4 and 5');
  });
});

describe('fileNameProblem', () => {
  it('accepts letters, digits, - and _ with an .xlsx or .xls ending, in any case', () => {
    for (const name of [
      'STL_soy_accessions.xlsx',
      'KCS-lines-2.XLS',
      'a.xls',
    ]) {
      expect(fileNameProblem(name, [])).toBeNull();
    }
  });

  it('refuses a space, naming it', () => {
    expect(fileNameProblem('STL soy accessions.xlsx', [])).toEqual({
      kind: 'file-name',
      message:
        'The file name "STL soy accessions.xlsx" can\'t contain spaces. Use letters, digits, - and _, ending in .xlsx or .xls.',
      rows: [],
    });
  });

  it('refuses other characters and other endings', () => {
    for (const name of [
      'STL(1).xlsx',
      'STL.soy.xlsx',
      'Ñandú.xlsx',
      'STL.csv',
      'STL',
    ]) {
      expect(fileNameProblem(name, [])?.message).toContain(
        'can only use letters, digits, - and _'
      );
    }
  });

  it('refuses a name already in the app, ignoring case, naming the existing file', () => {
    expect(
      fileNameProblem('kcs_lines.xlsx', ['STL_soy.xlsx', 'KCS_lines.xlsx'])
    ).toEqual({
      kind: 'duplicate-file',
      message:
        'An accession file named "KCS_lines.xlsx" already exists. Rename this one before uploading.',
      rows: [],
    });
  });
});

describe('rowProblems', () => {
  it('passes a clean file', () => {
    expect(
      rowProblems([row(2, 'STL-001', 'Col-0'), row(4, 'STL_002', 'Ler')])
    ).toEqual([]);
  });

  it('refuses barcodes a scan could never match, listing their rows', () => {
    const problems = rowProblems([
      row(2, 'STL 003', 'Col-0'),
      row(3, 'STL.004', 'Col-0'),
      row(4, 'STL/5', 'Col-0'),
      row(5, 'STL#6', 'Col-0'),
      row(6, '1.5E+11', 'Col-0'),
      row(7, 'STL-007', 'Col-0'),
    ]);
    expect(problems).toEqual([
      {
        kind: 'barcode-characters',
        message:
          'Plant barcodes can only use letters, digits, - and _, or a scan could never match them: rows 2, 3, 4, 5 and 6.',
        rows: [2, 3, 4, 5, 6],
        before:
          'Plant barcodes can only use letters, digits, - and _, or a scan could never match them: ',
        after: '.',
      },
    ]);
  });

  it('refuses a barcode repeated in any case, naming it and its rows', () => {
    expect(
      rowProblems([
        row(4, 'STL-003', 'Col-0'),
        row(5, 'STL-004', 'Col-0'),
        row(9, 'stl-003', 'Ler'),
      ])
    ).toEqual([
      {
        kind: 'duplicate-barcode',
        message:
          'Plant barcode "STL-003" appears more than once: rows 4 and 9.',
        rows: [4, 9],
        before: 'Plant barcode "STL-003" appears more than once: ',
        after: '.',
      },
    ]);
  });

  it('refuses rows with an empty barcode, accession or both, fully empty rows included', () => {
    expect(
      rowProblems([
        row(5, '', ''),
        row(7, 'STL-007', ''),
        row(8, '', 'Col-0'),
        row(9, 'STL-009', 'Ler'),
      ])
    ).toEqual([
      {
        kind: 'empty-cells',
        message:
          'Rows 5, 7 and 8 have an empty plant barcode or accession. Fix them in Excel and upload the file again.',
        rows: [5, 7, 8],
        before: '',
        after:
          ' have an empty plant barcode or accession. Fix them in Excel and upload the file again.',
      },
    ]);
  });

  it('says "Row 5 has" for one empty row', () => {
    expect(rowProblems([row(5, '', ''), row(6, 'A', 'B')])[0].message).toBe(
      'Row 5 has an empty plant barcode or accession. Fix them in Excel and upload the file again.'
    );
  });

  it('treats surrounding spaces as empty, not as part of a barcode', () => {
    expect(kinds([row(2, '  STL-001 ', ' Col-0 ')])).toEqual([]);
    expect(kinds([row(2, '   ', 'Col-0')])).toEqual(['empty-cells']);
  });

  it('refuses a file with no rows', () => {
    expect(kinds([])).toEqual(['no-rows']);
  });

  it('splits each row problem around its row list, for the page to link the rows', () => {
    for (const p of rowProblems([
      row(2, 'STL 1', 'Col-0'),
      row(3, 'STL-2', 'Col-0'),
      row(4, 'stl-2', 'Col-0'),
      row(5, '', ''),
    ])) {
      const rows =
        p.before === '' ? describeRows(p.rows, true) : describeRows(p.rows);
      expect(`${p.before}${rows}${p.after}`).toBe(p.message);
    }
  });
});

describe('checkAccessionFile', () => {
  it('lists the file-name problem first, then the rows', () => {
    expect(
      checkAccessionFile({
        fileName: 'STL soy.xlsx',
        rows: [row(2, 'STL 1', 'Col-0')],
        existingNames: [],
      }).map((p) => p.kind)
    ).toEqual(['file-name', 'barcode-characters']);
  });
});

describe('uploadableMappings', () => {
  it('trims every row and keeps its spreadsheet row', () => {
    expect(
      uploadableMappings([
        row(2, ' STL-001 ', ' Col-0 '),
        row(4, 'STL-002', 'Ler'),
      ])
    ).toEqual([
      { row: 2, plant_barcode: 'STL-001', accession_name: 'Col-0' },
      { row: 4, plant_barcode: 'STL-002', accession_name: 'Ler' },
    ]);
  });
});

describe('FIRST_DATA_ROW', () => {
  it('is the row under the header', () => {
    expect(FIRST_DATA_ROW).toBe(2);
  });
});
