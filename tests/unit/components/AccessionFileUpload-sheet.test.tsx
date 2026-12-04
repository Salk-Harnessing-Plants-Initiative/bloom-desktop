/**
 * The accession upload form on sheets that need care: barcodes stored as numbers in
 * Excel (#523), a table that doesn't start at A1, and a sheet with no header (#524).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import * as XLSX from 'xlsx';
import { AccessionFileUpload } from '../../../src/renderer/components/AccessionFileUpload';
import {
  openUpload,
  problemList,
  uploadButton,
} from './accession-upload-helpers';

const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (global.window as any).electron.database.accessions = {
    createWithMappings: vi.fn(),
  };
});

function fileOf(ws: XLSX.WorkSheet): File {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  return new File(
    [XLSX.write(wb, { type: 'array', bookType: 'xlsx' })],
    'a.xlsx',
    {
      type: XLSX_TYPE,
    }
  );
}

const note = () => screen.queryByTestId('number-barcode-note');

describe('AccessionFileUpload, barcodes stored as numbers (#523)', () => {
  it('names the rows whose barcode is a number, and still allows Upload', async () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Barcode', 'Line'],
      ['P-2', 'Col-0'],
      [124, 'Col-0'],
      ['00125', 'Col-0'],
      [126, 'Ler'],
    ]);
    ws.A4 = { t: 'n', v: 125, z: '00000' };
    await openUpload('a.xlsx', [], [], vi.fn(), fileOf(ws));

    expect(note()).toHaveTextContent(
      'Rows 3 and 5: barcode is a number in Excel. If it should start with 0, format the column as Text and upload again.'
    );
    expect(screen.getByTestId('cell-4-barcode')).toHaveTextContent('00125');
    expect(uploadButton()).toBeEnabled();
  });

  it('shows no note when the barcodes are text, or only the accession is a number', async () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Barcode', 'Line'],
      ['00124', 7],
    ]);
    await openUpload('a.xlsx', [], [], vi.fn(), fileOf(ws));

    expect(note()).not.toBeInTheDocument();
  });

  it('says "Row" for one row, and drops the row once its barcode is edited', async () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Barcode', 'Line'],
      [124, 'Col-0'],
    ]);
    const { user } = await openUpload('a.xlsx', [], [], vi.fn(), fileOf(ws));
    expect(note()).toHaveTextContent('Row 2: barcode is a number in Excel.');

    await user.click(screen.getByTestId('cell-2-barcode'));
    const input = within(screen.getByTestId('cell-2-barcode')).getByRole(
      'textbox'
    );
    await user.clear(input);
    await user.type(input, '00124{Enter}');

    expect(note()).not.toBeInTheDocument();
  });
});

describe('AccessionFileUpload, where the table is (#524)', () => {
  it('reports a problem on the Excel row of a table that starts at B3', async () => {
    const ws = XLSX.utils.aoa_to_sheet(
      [
        ['Barcode', 'Line'],
        ['P-4', 'Col-0'],
        ['P-4', 'Ler'],
      ],
      { origin: 'B3' }
    );
    ws['!ref'] = 'A1:C5';
    await openUpload('a.xlsx', [], [], vi.fn(), fileOf(ws));

    expect(problemList()).toHaveTextContent('Rows 4 and 5: duplicate barcode');
  });

  it('says so when a sheet has no column headers', async () => {
    const ws = XLSX.utils.aoa_to_sheet([[]]);
    ws['!ref'] = 'A1:C3';
    render(<AccessionFileUpload onUploadComplete={vi.fn()} />);
    await userEvent.upload(screen.getByTestId('file-input'), fileOf(ws));

    expect(
      await screen.findByText('No column headers found in this sheet')
    ).toBeInTheDocument();
  });
});
