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

function fileOf(...sheets: XLSX.WorkSheet[]): File {
  const wb = XLSX.utils.book_new();
  sheets.forEach((ws, i) =>
    XLSX.utils.book_append_sheet(wb, ws, `Sheet${i + 1}`)
  );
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
      'Rows 3 and 5: barcode is a number in Excel, so a leading 0 would be lost. If it should start with 0, format the column as Text, type those barcodes again, and upload the file again.'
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
    expect(note()).toHaveTextContent('Row 2: barcode is a number in Excel,');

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

  it('lets users switch from a sheet with no headers to one with a table', async () => {
    const empty = XLSX.utils.aoa_to_sheet([[]]);
    empty['!ref'] = 'A1:C3';
    const table = XLSX.utils.aoa_to_sheet([
      ['Barcode', 'Line'],
      ['P-2', 'Col-0'],
    ]);
    const user = userEvent.setup();
    render(<AccessionFileUpload onUploadComplete={vi.fn()} />);
    await user.upload(screen.getByTestId('file-input'), fileOf(empty, table));
    await screen.findByText('No column headers found in this sheet');

    await user.selectOptions(screen.getByTestId('sheet-selector'), 'Sheet2');

    expect(
      screen.queryByText('No column headers found in this sheet')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('preview-table')).toHaveTextContent('P-2');
  });
});

describe('AccessionFileUpload, Excel errors in the sheet', () => {
  it('shows #N/A as Excel does, marks it, and holds Upload until it is fixed', async () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Barcode', 'Line'],
      ['P-2', 'x'],
    ]);
    ws.B2 = { t: 'e', v: 42, w: '#N/A' };
    const { user } = await openUpload('a.xlsx', [], [], vi.fn(), fileOf(ws));

    const cell = screen.getByTestId('cell-2-accession');
    expect(cell).toHaveTextContent('#N/A');
    expect(cell).toHaveAttribute('title', 'Excel error');
    expect(problemList()).toHaveTextContent(
      'Row 2: accession is an Excel error, such as #N/A.'
    );
    expect(uploadButton()).toBeDisabled();

    await user.click(cell);
    const input = within(cell).getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'Col-0{Enter}');

    expect(problemList()).not.toBeInTheDocument();
    expect(uploadButton()).toBeEnabled();
  });
});
