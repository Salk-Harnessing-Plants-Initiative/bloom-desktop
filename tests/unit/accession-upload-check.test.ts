/**
 * Unit tests: the main process refuses an accession file upload that breaks the
 * upload rules, before anything is saved.
 */
import { describe, it, expect, vi } from 'vitest';
import { checkAccessionUpload } from '../../src/main/accession-upload-check';

/** The refusal message, or null when the upload can be saved. */
const accessionUploadRefusal = async (
  ...args: Parameters<typeof checkAccessionUpload>
) => {
  const result = await checkAccessionUpload(...args);
  return 'error' in result ? result.error : null;
};

const dbWithNames = (...names: string[]) => ({
  accessions: {
    findMany: vi.fn().mockResolvedValue(names.map((name) => ({ name }))),
  },
});

const good = [
  { plant_barcode: 'STL-001', accession_name: 'Col-0' },
  { plant_barcode: 'STL-002', accession_name: 'Ler' },
];

describe('accessionUploadRefusal', () => {
  it('allows a clean upload', async () => {
    expect(
      await accessionUploadRefusal(
        dbWithNames('KCS_lines.xlsx'),
        { name: 'STL_soy.xlsx' },
        good
      )
    ).toBeNull();
  });

  it('refuses every problem at once, naming the rows the page sent', async () => {
    const refusal = await accessionUploadRefusal(
      dbWithNames(),
      { name: 'STL soy.xlsx' },
      [
        { plant_barcode: 'STL 003', accession_name: 'Col-0', row: 4 },
        { plant_barcode: 'STL-004', accession_name: '', row: 7 },
      ]
    );
    expect(refusal).toBe(
      'The file name "STL soy.xlsx" can\'t contain spaces. Use letters, digits, - and _, ending in .xlsx or .xls. ' +
        'Row 7 has an empty plant barcode or accession. Fix them in Excel and upload the file again. ' +
        'Plant barcodes can only use letters, digits, - and _, or a scan could never match them: row 4.'
    );
  });

  it('numbers rows from 2 when the caller sends none', async () => {
    const refusal = await accessionUploadRefusal(
      dbWithNames(),
      { name: 'STL_soy.xlsx' },
      [good[0], { plant_barcode: 'stl-001', accession_name: 'Ler' }]
    );
    expect(refusal).toBe(
      'Plant barcode "STL-001" appears more than once: rows 2 and 3.'
    );
  });

  it('refuses a file name already in the app, ignoring case', async () => {
    expect(
      await accessionUploadRefusal(
        dbWithNames('STL_Soy.xlsx'),
        { name: 'stl_soy.xlsx' },
        good
      )
    ).toContain('"STL_Soy.xlsx" already exists');
  });

  it('refuses a fully empty row instead of skipping it', async () => {
    expect(
      await accessionUploadRefusal(dbWithNames(), { name: 'STL_soy.xlsx' }, [
        good[0],
        { plant_barcode: ' ', accession_name: '', row: 9 },
      ])
    ).toBe(
      'Row 9 has an empty plant barcode or accession. Fix them in Excel and upload the file again.'
    );
  });

  it('returns the checked rows to save: trimmed, numbered, with the trimmed name', async () => {
    expect(
      await checkAccessionUpload(dbWithNames(), { name: ' STL_soy.xlsx ' }, [
        { plant_barcode: ' STL-001 ', accession_name: ' Col-0 ', row: 4 },
        { plant_barcode: 'STL-002', accession_name: 'Ler' },
      ])
    ).toEqual({
      name: 'STL_soy.xlsx',
      mappings: [
        { row: 4, plant_barcode: 'STL-001', accession_name: 'Col-0' },
        { row: 3, plant_barcode: 'STL-002', accession_name: 'Ler' },
      ],
    });
  });

  it('refuses malformed input without reading', async () => {
    const db = dbWithNames();
    expect(await accessionUploadRefusal(db, null, good)).toBe(
      'The file name must be text.'
    );
    expect(await accessionUploadRefusal(db, { name: 'a.xlsx' }, 'x')).toBe(
      'The plant mappings must be a list.'
    );
    expect(
      await accessionUploadRefusal(db, { name: 'a.xlsx' }, [
        { plant_barcode: 5 },
      ])
    ).toBe('Each plant mapping needs a text plant barcode and accession name.');
    expect(db.accessions.findMany).not.toHaveBeenCalled();
  });
});
