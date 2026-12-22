/**
 * Shared setup for the accession upload form tests: an in-memory Excel file, and the
 * form opened on it with the Barcode and Line columns chosen.
 */
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as XLSX from 'xlsx';
import { AccessionFileUpload } from '../../../src/renderer/components/AccessionFileUpload';

export function excel(name: string, rows: string[][]): File {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
  return new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/** A sheet with `count` complete data rows, P-2, P-3, … numbered as Excel does. */
export function plantRows(count: number): string[][] {
  return [
    ['Barcode', 'Line', 'Extra'],
    ...[...Array(count)].map((_, i) => [`P-${i + 2}`, 'Col-0', 'x']),
  ];
}

export async function openUpload(
  name: string,
  rows: string[][],
  existingNames: string[] = [],
  onUploadComplete = vi.fn(),
  /** A ready-made file instead of one built from `name` and `rows`. */
  file?: File
) {
  const user = userEvent.setup();
  const view = render(
    <AccessionFileUpload
      onUploadComplete={onUploadComplete}
      existingNames={existingNames}
    />
  );
  await user.upload(
    screen.getByTestId('file-input'),
    file ?? excel(name, rows)
  );
  await screen.findByTestId('plant-id-selector');
  await user.selectOptions(screen.getByTestId('plant-id-selector'), 'Barcode');
  await user.selectOptions(screen.getByTestId('accession-selector'), 'Line');
  return { user, ...view };
}

export const uploadButton = () => screen.getByTestId('upload-button');
export const problemList = () => screen.queryByTestId('upload-problems');
