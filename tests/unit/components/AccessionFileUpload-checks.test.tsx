/**
 * The accession file upload's checks and editable preview: problems are listed with
 * their rows, the cells at fault are marked, Upload waits until nothing is wrong,
 * and fixing a cell or the file name in place is what gets uploaded.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as XLSX from 'xlsx';
import { SUCCESS_PAUSE_MS } from '../../../src/renderer/hooks/useAccessionUpload';
import {
  openUpload,
  problemList,
  uploadButton,
} from './accession-upload-helpers';

let createWithMappings: ReturnType<typeof vi.fn>;

beforeEach(() => {
  createWithMappings = vi.fn().mockResolvedValue({
    success: true,
    data: { id: 'new', name: 'x', mappingCount: 2 },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (global.window as any).electron.database.accessions = { createWithMappings };
});

const open = async (
  name: string,
  rows: string[][],
  existingNames: string[] = []
) => (await openUpload(name, rows, existingNames)).user;
const problems = problemList;

describe('AccessionFileUpload checks', () => {
  it('marks a barcode a scan could never match, holds Upload, and uploads the fixed cell', async () => {
    const user = await open('STL_soy.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
      ['STL 002', 'Col-0'],
    ]);
    expect(problems()).toHaveTextContent(
      'Row 3: barcode can only use letters, digits, - and _.'
    );
    const cell = screen.getByTestId('cell-3-barcode');
    expect(cell).toHaveAttribute('title', 'Only letters, digits, - and _');
    expect(uploadButton()).toBeDisabled();

    await user.click(cell);
    const input = within(cell).getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'STL-002{Enter}');

    expect(problems()).not.toBeInTheDocument();
    expect(uploadButton()).toBeEnabled();
    await user.click(uploadButton());
    await waitFor(() =>
      expect(createWithMappings).toHaveBeenCalledWith(
        { name: 'STL_soy.xlsx' },
        [
          { plant_barcode: 'STL-001', accession_name: 'Col-0', row: 2 },
          { plant_barcode: 'STL-002', accession_name: 'Col-0', row: 3 },
        ]
      )
    );
  });

  it('refuses a file name with spaces until it is fixed in the field', async () => {
    const user = await open('STL soy.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
    ]);
    expect(problems()).toHaveTextContent("can't contain spaces");
    expect(uploadButton()).toBeDisabled();

    await user.clear(screen.getByTestId('upload-file-name'));
    await user.type(screen.getByTestId('upload-file-name'), 'STL_soy.xlsx');
    expect(problems()).not.toBeInTheDocument();
    await user.click(uploadButton());
    await waitFor(() =>
      expect(createWithMappings.mock.calls[0][0]).toEqual({
        name: 'STL_soy.xlsx',
      })
    );
  });

  it('refuses a file name already in the app, ignoring case', async () => {
    await open(
      'kcs_lines.xlsx',
      [
        ['Barcode', 'Line'],
        ['K-1', 'Col-0'],
      ],
      ['KCS_lines.xlsx']
    );
    expect(problems()).toHaveTextContent(
      'An accession file named "KCS_lines.xlsx" already exists.'
    );
    expect(uploadButton()).toBeDisabled();
  });

  it('lists duplicate barcodes, blank rows and missing accessions apart', async () => {
    await open('Mixed.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
      ['stl-001', 'Ler'],
      ['', ''],
      ['STL-004', ''],
    ]);
    expect(problems()).toHaveTextContent('Row 4: blank row.');
    expect(problems()).toHaveTextContent('Row 5: missing accession.');
    expect(problems()).toHaveTextContent(
      'Rows 2 and 3: duplicate barcode "STL-001".'
    );
    expect(screen.getByTestId('cell-5-accession')).toHaveAttribute(
      'title',
      'Missing'
    );
    expect(screen.getByTestId('cell-5-barcode')).not.toHaveAttribute('title');
    expect(screen.getByTestId('cell-4-barcode')).toHaveAttribute(
      'title',
      'Blank row'
    );
    expect(uploadButton()).toBeDisabled();
  });

  it('refuses the same column for both', async () => {
    const user = await open('STL_soy.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
    ]);
    await user.selectOptions(
      screen.getByTestId('accession-selector'),
      'Barcode'
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Choose different columns for the plant barcode and the accession.'
    );
    expect(uploadButton()).toBeDisabled();
  });

  it('keeps Upload disabled after a successful upload, until the form resets', async () => {
    const user = await open('STL_soy.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
    ]);
    await user.click(uploadButton());
    expect(await screen.findByText('Done uploading!')).toBeInTheDocument();
    expect(uploadButton()).toBeDisabled();
    expect(screen.getByTestId('upload-file-name')).toBeDisabled();
    expect(screen.getByTestId('file-input')).toBeDisabled();
    expect(screen.getByTestId('plant-id-selector')).toBeDisabled();
    expect(screen.getByTestId('accession-selector')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete row 2' })).toBeDisabled();
    await user.click(uploadButton());
    expect(createWithMappings).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Done uploading!')).toBeInTheDocument();
  });

  it('locks the sheet picker during "Done uploading!"', async () => {
    const wb = XLSX.utils.book_new();
    for (const name of ['Plants', 'Notes']) {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
          ['Barcode', 'Line'],
          ['STL-001', 'Col-0'],
        ]),
        name
      );
    }
    const file = new File(
      [XLSX.write(wb, { type: 'array', bookType: 'xlsx' })],
      'STL_soy.xlsx',
      {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }
    );
    const { user } = await openUpload('unused.xlsx', [], [], vi.fn(), file);
    expect(screen.getByTestId('sheet-selector')).toBeEnabled();
    await user.click(uploadButton());
    await screen.findByText('Done uploading!');
    expect(screen.getByTestId('sheet-selector')).toBeDisabled();
  });

  it('refreshes the list once "Done uploading!" has shown', async () => {
    const onUploadComplete = vi.fn();
    const { user } = await openUpload(
      'STL_soy.xlsx',
      [
        ['Barcode', 'Line'],
        ['STL-001', 'Col-0'],
      ],
      [],
      onUploadComplete
    );
    await user.click(uploadButton());
    await screen.findByText('Done uploading!');
    expect(onUploadComplete).not.toHaveBeenCalled();
    await waitFor(() => expect(onUploadComplete).toHaveBeenCalledTimes(1), {
      timeout: SUCCESS_PAUSE_MS + 1000,
    });
    expect(screen.queryByTestId('preview-table')).not.toBeInTheDocument();
  });

  it('locks Cancel during "Done uploading!", so the list is still refreshed (#520)', async () => {
    const onUploadComplete = vi.fn();
    const { user } = await openUpload(
      'STL_soy.xlsx',
      [
        ['Barcode', 'Line'],
        ['STL-001', 'Col-0'],
      ],
      [],
      onUploadComplete
    );
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel).toBeEnabled();
    await user.click(uploadButton());
    await screen.findByText('Done uploading!');
    expect(cancel).toBeDisabled();
    await user.click(cancel);
    await waitFor(() => expect(onUploadComplete).toHaveBeenCalledTimes(1), {
      timeout: SUCCESS_PAUSE_MS + 1000,
    });
  });

  it('locks Cancel while the file is saving', async () => {
    createWithMappings.mockReturnValue(new Promise(() => undefined));
    const user = await open('STL_soy.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
    ]);
    await user.click(uploadButton());
    await screen.findByRole('button', { name: 'Uploading...' });
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('shows no hover tint on Cancel while it is disabled', async () => {
    await open('STL_soy.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
    ]);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveClass('enabled:hover:bg-gray-100');
    expect(cancel).not.toHaveClass('hover:bg-gray-100');
  });

  it('leaves no "Uploading..." behind after a refused upload and Cancel', async () => {
    createWithMappings.mockResolvedValue({
      success: false,
      error: 'An accession file named "STL_soy.xlsx" already exists.',
    });
    const user = await open('STL_soy.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
    ]);
    await user.click(uploadButton());
    await screen.findByText(
      'An accession file named "STL_soy.xlsx" already exists.'
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByText(
        'An accession file named "STL_soy.xlsx" already exists.'
      )
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Uploading...')).not.toBeInTheDocument();
  });

  it('refreshes nothing if the page is left while the file is saving', async () => {
    let finishSave: (value: unknown) => void = () => undefined;
    createWithMappings.mockReturnValue(
      new Promise((resolve) => {
        finishSave = resolve;
      })
    );
    const onUploadComplete = vi.fn();
    const { user, unmount } = await openUpload(
      'STL_soy.xlsx',
      [
        ['Barcode', 'Line'],
        ['STL-001', 'Col-0'],
      ],
      [],
      onUploadComplete
    );
    await user.click(uploadButton());
    await screen.findByRole('button', { name: 'Uploading...' });
    unmount();
    finishSave({
      success: true,
      data: { id: 'new', name: 'x', mappingCount: 1 },
    });
    await new Promise((resolve) => setTimeout(resolve, SUCCESS_PAUSE_MS + 200));
    expect(onUploadComplete).not.toHaveBeenCalled();
  });

  it('does nothing if the page is left during "Done uploading!"', async () => {
    const onUploadComplete = vi.fn();
    const { user, unmount } = await openUpload(
      'STL_soy.xlsx',
      [
        ['Barcode', 'Line'],
        ['STL-001', 'Col-0'],
      ],
      [],
      onUploadComplete
    );
    await user.click(uploadButton());
    await screen.findByText('Done uploading!');
    unmount();
    await new Promise((resolve) => setTimeout(resolve, SUCCESS_PAUSE_MS + 200));
    expect(onUploadComplete).not.toHaveBeenCalled();
  });

  it("shows the main process's refusal", async () => {
    createWithMappings.mockResolvedValue({
      success: false,
      error: 'An accession file named "STL_soy.xlsx" already exists.',
    });
    const user = await open('STL_soy.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
    ]);
    await user.click(uploadButton());
    expect(
      await screen.findByText(
        'An accession file named "STL_soy.xlsx" already exists.'
      )
    ).toBeInTheDocument();
  });
});
