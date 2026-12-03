/**
 * An opened accession file's plants: scanned plants are marked and locked; the others'
 * barcode and accession can be edited in place, and a refusal is shown.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { AccessionMappingsTable } from '../../../src/renderer/components/AccessionMappingsTable';

const MAPPINGS = [
  { id: 'm1', plant_barcode: 'STL-001', accession_name: 'Col-0' },
  { id: 'm2', plant_barcode: 'STL-002', accession_name: 'Ler' },
];

let scannedBarcodes: ReturnType<typeof vi.fn>;
let updateMapping: ReturnType<typeof vi.fn>;

beforeEach(() => {
  scannedBarcodes = vi
    .fn()
    .mockResolvedValue({ success: true, data: ['stl-001'] });
  updateMapping = vi.fn(async (id: string, data: object) => ({
    success: true,
    data: { ...MAPPINGS.find((m) => m.id === id)!, ...data },
  }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (global.window as any).electron.database.accessions = {
    scannedBarcodes,
    updateMapping,
  };
});

function renderTable(onSaved = vi.fn()) {
  render(
    <AccessionMappingsTable
      accessionId="acc-1"
      mappings={MAPPINGS}
      onSaved={onSaved}
    />
  );
  return onSaved;
}

describe('AccessionMappingsTable', () => {
  it('marks a scanned plant and locks its row', async () => {
    const user = userEvent.setup();
    renderTable();
    expect(await screen.findByText('Scanned')).toBeInTheDocument();
    expect(scannedBarcodes).toHaveBeenCalledWith('acc-1');
    await user.click(screen.getByText('STL-001'));
    await user.click(screen.getByText('Col-0'));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it("edits an unscanned plant's barcode in place", async () => {
    const user = userEvent.setup();
    const onSaved = renderTable();
    await screen.findByText('Scanned');
    await user.click(screen.getByText('STL-002'));
    const input = screen.getByRole('textbox', { name: 'Plant barcode' });
    await user.clear(input);
    await user.type(input, 'STL-010{Enter}');
    await waitFor(() =>
      expect(updateMapping).toHaveBeenCalledWith('m2', {
        plant_barcode: 'STL-010',
      })
    );
    expect(onSaved).toHaveBeenCalledWith({
      id: 'm2',
      plant_barcode: 'STL-010',
      accession_name: 'Ler',
    });
  });

  it('shows the refusal and keeps the old value', async () => {
    updateMapping.mockResolvedValue({
      success: false,
      error: 'STL-001 is already in this file.',
    });
    const user = userEvent.setup();
    const onSaved = renderTable();
    await screen.findByText('Scanned');
    await user.click(screen.getByText('STL-002'));
    const input = screen.getByRole('textbox', { name: 'Plant barcode' });
    await user.clear(input);
    await user.type(input, 'stl-001{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'STL-001 is already in this file.'
    );
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('shows an error when the save itself fails, and keeps the old value', async () => {
    updateMapping.mockRejectedValue(new Error('No handler registered'));
    const user = userEvent.setup();
    const onSaved = renderTable();
    await screen.findByText('Scanned');
    await user.click(screen.getByText('Ler'));
    const input = screen.getByRole('textbox', { name: 'Accession' });
    await user.clear(input);
    await user.type(input, 'Cvi{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The change could not be saved (No handler registered).'
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByText('Ler')).toBeInTheDocument();
  });

  it('saves nothing when the value is unchanged, and Escape cancels', async () => {
    const user = userEvent.setup();
    renderTable();
    await screen.findByText('Scanned');
    await user.click(screen.getByText('Ler'));
    await user.keyboard('{Enter}');
    await user.click(screen.getByText('Ler'));
    await user.type(screen.getByRole('textbox'), 'xx{Escape}');
    // Escape closes the editor and keeps the old value, and nothing saves it later.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByText('Ler')).toBeInTheDocument();
    await user.tab();
    await user.click(screen.getByText('STL-002'));
    expect(updateMapping).not.toHaveBeenCalled();
  });

  it('locks every row, and says why, when it cannot tell which are scanned', async () => {
    scannedBarcodes.mockResolvedValue({
      success: false,
      error: 'database is locked',
    });
    const user = userEvent.setup();
    renderTable();
    expect(
      await screen.findByText(
        /Couldn.t check which plants are scanned \(database is locked\)/
      )
    ).toBeInTheDocument();
    await user.click(screen.getByText('STL-002'));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
