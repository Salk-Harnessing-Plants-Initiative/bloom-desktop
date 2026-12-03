/**
 * The accession file upload's checks and editable preview: problems are listed with
 * their rows, the cells at fault are marked, Upload waits until nothing is wrong,
 * and fixing a cell or the file name in place is what gets uploaded.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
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
/** How long "Done uploading!" stays before the form resets. */
const SUCCESS_PAUSE_MS = 1500;

describe('AccessionFileUpload checks', () => {
  it('marks a barcode a scan could never match, holds Upload, and uploads the fixed cell', async () => {
    const user = await open('STL_soy.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
      ['STL 002', 'Col-0'],
    ]);
    expect(problems()).toHaveTextContent(
      'Plant barcodes can only use letters, digits, - and _, or a scan could never match them: row 3.'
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

  it('lists duplicate barcodes and rows with empty cells, fully empty rows included', async () => {
    await open('Mixed.xlsx', [
      ['Barcode', 'Line'],
      ['STL-001', 'Col-0'],
      ['stl-001', 'Ler'],
      ['', ''],
      ['STL-004', ''],
    ]);
    expect(problems()).toHaveTextContent(
      'Rows 4 and 5 have an empty plant barcode or accession. Fix them in Excel and upload the file again.'
    );
    expect(problems()).toHaveTextContent(
      'Plant barcode "STL-001" appears more than once: rows 2 and 3.'
    );
    expect(screen.getByTestId('cell-5-accession')).toHaveAttribute(
      'title',
      'Empty: fill it in, delete the row, or fix the file in Excel'
    );
    expect(screen.getByTestId('cell-5-barcode')).not.toHaveAttribute('title');
    expect(screen.getByTestId('cell-4-barcode')).toHaveAttribute('title');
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
