/**
 * Capture Scan's plant barcode check (#526, #475): a barcode typed in another case takes
 * the file's spelling and finds its accession; a barcode passes only once its accession
 * is known; a list that is loading, failed or empty lets nothing through; and a lookup
 * that finishes after the barcode changed is ignored.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { useState } from 'react';
import { PlantBarcodeInput } from '../../../src/components/PlantBarcodeInput';

type Lookup = { success: boolean; data?: string | null; error?: string };

let getPlantBarcodes: ReturnType<typeof vi.fn>;
let getAccessionNameByBarcode: ReturnType<typeof vi.fn>;
let validation: ReturnType<typeof vi.fn>;

const ACCESSIONS: Record<string, string> = {
  'STL-004': 'Col-0',
  'STL-005': 'Ler',
};

beforeEach(() => {
  getPlantBarcodes = vi
    .fn()
    .mockResolvedValue({
      success: true,
      data: ['STL-004', 'STL-005', 'STL-006'],
    });
  getAccessionNameByBarcode = vi.fn(
    async (barcode: string): Promise<Lookup> => ({
      success: true,
      data: ACCESSIONS[barcode] ?? null,
    })
  );
  validation = vi.fn();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = (global.window as any).electron.database;
  db.accessions = {
    ...db.accessions,
    getPlantBarcodes,
    getAccessionNameByBarcode,
  };
});

/** A parent that keeps the barcode and accession, as Capture Scan's form does. */
function Form({ accessionId = 'acc-1' }: { accessionId?: string | null }) {
  const [value, setValue] = useState('');
  const [accession, setAccession] = useState<string | null>(null);
  return (
    <>
      <PlantBarcodeInput
        value={value}
        onChange={setValue}
        onAccessionNameFound={setAccession}
        onValidationChange={validation}
        experimentId="exp-1"
        accessionId={accessionId}
      />
      <output data-testid="accession">{accession ?? ''}</output>
    </>
  );
}

const input = () => screen.getByTestId('plant-barcode-input');
const lastValidation = () => validation.mock.calls.at(-1);

describe('PlantBarcodeInput check', () => {
  it('changes a barcode typed in another case to the file spelling, and finds its accession', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await waitFor(() => expect(getPlantBarcodes).toHaveBeenCalled());
    await user.type(input(), 'stl-004');
    await waitFor(() => expect(input()).toHaveValue('STL-004'));
    await waitFor(() =>
      expect(screen.getByTestId('accession')).toHaveTextContent('Col-0')
    );
    expect(getAccessionNameByBarcode).toHaveBeenLastCalledWith(
      'STL-004',
      'exp-1'
    );
    expect(lastValidation()).toEqual([true, undefined]);
  });

  it('fails a barcode in the file whose accession is not found', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await waitFor(() => expect(getPlantBarcodes).toHaveBeenCalled());
    await user.type(input(), 'STL-006');
    expect(
      await screen.findByText(/No accession found for this plant/)
    ).toBeInTheDocument();
    expect(lastValidation()?.[0]).toBe(false);
    expect(screen.getByTestId('accession')).toHaveTextContent('');
  });

  it('fails when the accession lookup itself fails', async () => {
    getAccessionNameByBarcode.mockResolvedValue({
      success: false,
      error: 'database is locked',
    });
    const user = userEvent.setup();
    render(<Form />);
    await waitFor(() => expect(getPlantBarcodes).toHaveBeenCalled());
    await user.type(input(), 'STL-004');
    expect(
      await screen.findByText(/No accession found for this plant/)
    ).toBeInTheDocument();
    expect(lastValidation()?.[0]).toBe(false);
  });

  it('does not pass a barcode while the file plants are still loading', async () => {
    getPlantBarcodes.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    render(<Form />);
    await user.type(input(), 'STL-004');
    expect(
      await screen.findByText(/Loading the accession file's plants/)
    ).toBeInTheDocument();
    expect(lastValidation()?.[0]).toBe(false);
    expect(getAccessionNameByBarcode).not.toHaveBeenCalled();
  });

  it('fails when the plants fail to load, and Retry loads them again', async () => {
    getPlantBarcodes.mockResolvedValueOnce({ success: false, error: 'x' });
    const user = userEvent.setup();
    render(<Form />);
    await user.type(input(), 'STL-004');
    expect(
      await screen.findByText(/Couldn't load the accession file's plants/)
    ).toBeInTheDocument();
    expect(lastValidation()?.[0]).toBe(false);

    await user.click(screen.getByTestId('plant-barcode-retry'));
    await waitFor(() =>
      expect(screen.getByTestId('accession')).toHaveTextContent('Col-0')
    );
    expect(getPlantBarcodes).toHaveBeenCalledTimes(2);
    expect(lastValidation()).toEqual([true, undefined]);
  });

  it('fails every barcode when the file has no plants', async () => {
    getPlantBarcodes.mockResolvedValue({ success: true, data: [] });
    const user = userEvent.setup();
    render(<Form />);
    await waitFor(() => expect(getPlantBarcodes).toHaveBeenCalled());
    await user.type(input(), 'STL-004');
    expect(
      await screen.findByText('This accession file has no plants.')
    ).toBeInTheDocument();
    expect(lastValidation()?.[0]).toBe(false);
  });

  it('still fails a barcode not in the file', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await waitFor(() => expect(getPlantBarcodes).toHaveBeenCalled());
    await user.type(input(), 'NOPE-1');
    expect(
      await screen.findByText('Barcode not found in accession file')
    ).toBeInTheDocument();
    expect(lastValidation()?.[0]).toBe(false);
  });

  it('requires an accession file', async () => {
    const user = userEvent.setup();
    render(<Form accessionId={null} />);
    await user.type(input(), 'STL-004');
    expect(
      await screen.findByText('Accession file required')
    ).toBeInTheDocument();
  });

  it('ignores a lookup that finishes after the barcode changed', async () => {
    let finishFirst: (r: Lookup) => void = () => undefined;
    getAccessionNameByBarcode.mockImplementation(
      async (barcode: string): Promise<Lookup> =>
        barcode === 'STL-004'
          ? new Promise((resolve) => {
              finishFirst = resolve;
            })
          : { success: true, data: ACCESSIONS[barcode] ?? null }
    );
    const user = userEvent.setup();
    render(<Form />);
    await waitFor(() => expect(getPlantBarcodes).toHaveBeenCalled());
    await user.type(input(), 'STL-004');
    await waitFor(() =>
      expect(getAccessionNameByBarcode).toHaveBeenCalledWith('STL-004', 'exp-1')
    );
    await user.clear(input());
    await user.type(input(), 'STL-005');
    await waitFor(() =>
      expect(screen.getByTestId('accession')).toHaveTextContent('Ler')
    );
    await act(async () => finishFirst({ success: true, data: 'Col-0' }));
    expect(screen.getByTestId('accession')).toHaveTextContent('Ler');
  });
});
