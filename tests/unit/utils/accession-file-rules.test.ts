import { describe, it, expect } from 'vitest';
import {
  checkAccessionFile,
  describeRows,
  FIRST_DATA_ROW,
  fileNameProblem,
  rowListParts,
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

describe('rowListParts', () => {
  it('gives the row numbers as numbers, between the text', () => {
    expect(rowListParts([4, 5, 9], true)).toEqual([
      'Rows ',
      4,
      ', ',
      5,
      ' and ',
      9,
    ]);
    expect(rowListParts([7])).toEqual(['row ', 7]);
    expect(rowListParts([...Array(12)].map((_, i) => i + 2)).at(-1)).toBe(
      ' and 2 more'
    );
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
          'Rows 2, 3, 4, 5 and 6: barcode can only use letters, digits, - and _.',
        rows: [2, 3, 4, 5, 6],
        after: ': barcode can only use letters, digits, - and _.',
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
        message: 'Rows 4 and 9: duplicate barcode "STL-003".',
        rows: [4, 9],
        after: ': duplicate barcode "STL-003".',
      },
    ]);
  });

  it('keeps blank rows, missing accessions and missing barcodes apart', () => {
    expect(
      rowProblems([
        row(5, '', ''),
        row(6, ' ', ''),
        row(7, 'STL-007', ''),
        row(8, '', 'Col-0'),
        row(9, 'STL-009', 'Ler'),
      ])
    ).toEqual([
      {
        kind: 'blank-rows',
        message: 'Rows 5 and 6: blank rows.',
        rows: [5, 6],
        after: ': blank rows.',
      },
      {
        kind: 'missing-accession',
        message: 'Row 7: missing accession.',
        rows: [7],
        after: ': missing accession.',
      },
      {
        kind: 'missing-barcode',
        message: 'Row 8: missing barcode.',
        rows: [8],
        after: ': missing barcode.',
      },
    ]);
  });

  it('says "blank row" for one blank row', () => {
    expect(rowProblems([row(5, '', ''), row(6, 'A', 'B')])[0].message).toBe(
      'Row 5: blank row.'
    );
  });

  it('treats surrounding spaces as empty, not as part of a barcode', () => {
    expect(kinds([row(2, '  STL-001 ', ' Col-0 ')])).toEqual([]);
    expect(kinds([row(2, '   ', 'Col-0')])).toEqual(['missing-barcode']);
    expect(kinds([row(2, 'STL-001', '  ')])).toEqual(['missing-accession']);
  });

  it('refuses Excel errors (#N/A, #REF! …) in barcodes and accessions, once each', () => {
    const problems = rowProblems([
      row(2, '#N/A', 'Col-0'),
      row(3, 'P-3', '#REF!'),
      row(4, 'P-4', ' #DIV/0! '),
      row(5, 'P-5', '#WTF?'),
    ]);
    expect(problems.map((p) => [p.kind, p.message])).toEqual([
      [
        'barcode-excel-error',
        'Row 2: barcode is an Excel error, such as #N/A. Fix it in Excel, or edit the cell here.',
      ],
      [
        'accession-excel-error',
        'Rows 3, 4 and 5: accession is an Excel error, such as #N/A. Fix it in Excel, or edit the cell here.',
      ],
    ]);
  });

  it('takes only exact Excel errors, not names that contain #', () => {
    expect(kinds([row(2, 'P-2', 'Col#1'), row(3, 'P-3', '#N/A x')])).toEqual(
      []
    );
  });

  it('refuses a file with no rows', () => {
    expect(kinds([])).toEqual(['no-rows']);
  });

  it('splits each row problem around its row list, for the page to link the rows', () => {
    const problems = rowProblems([
      row(2, 'STL 1', 'Col-0'),
      row(3, 'STL-2', 'Col-0'),
      row(4, 'stl-2', 'Col-0'),
      row(5, '', ''),
      row(6, 'STL-6', ''),
      row(7, '', 'Col-0'),
    ]);
    expect(problems).toHaveLength(5);
    for (const p of problems) {
      expect(describeRows(p.rows, true) + p.after).toBe(p.message);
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
