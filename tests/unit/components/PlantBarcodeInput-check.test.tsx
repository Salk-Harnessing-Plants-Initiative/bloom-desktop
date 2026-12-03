/**
 * Capture Scan's plant barcode check (#526, #475): a barcode typed in another case takes
 * the file's spelling and finds its accession; a barcode passes only once its accession
 * is known; a list that is loading, failed or empty lets nothing through; a failed
 * lookup says so and can be retried; and a lookup or list that finishes late is ignored.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { useState } from 'react';
import { PlantBarcodeInput } from '../../../src/components/PlantBarcodeInput';
import { findFileBarcode } from '../../../src/renderer/hooks/usePlantBarcodeCheck';

type Lookup = { success: boolean; data?: string | null; error?: string };

let getPlantBarcodes: ReturnType<typeof vi.fn>;
let getAccessionNameByBarcode: ReturnType<typeof vi.fn>;
let validation: ReturnType<typeof vi.fn>;

const ACCESSIONS: Record<string, string> = {
  'STL-004': 'Col-0',
  'STL-005': 'Ler',
};

beforeEach(() => {
  getPlantBarcodes = vi.fn().mockResolvedValue({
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
      await screen.findByText(
        'No accession for this plant in the accession file. Add it on the Accessions page, then scan again.'
      )
    ).toBeInTheDocument();
    expect(lastValidation()?.[0]).toBe(false);
    expect(screen.getByTestId('accession')).toHaveTextContent('');
  });

  it('says the lookup failed, not that the plant has no accession, and Retry looks it up again', async () => {
    getAccessionNameByBarcode.mockResolvedValueOnce({
      success: false,
      error: 'database is locked',
    });
    const user = userEvent.setup();
    render(<Form />);
    await waitFor(() => expect(getPlantBarcodes).toHaveBeenCalled());
    await user.type(input(), 'STL-004');
    expect(
      await screen.findByText("Couldn't look up this plant's accession.")
    ).toBeInTheDocument();
    expect(lastValidation()?.[0]).toBe(false);

    await user.click(screen.getByTestId('plant-barcode-retry'));
    await waitFor(() =>
      expect(screen.getByTestId('accession')).toHaveTextContent('Col-0')
    );
    expect(lastValidation()).toEqual([true, undefined]);
  });

  it('says the lookup failed when the lookup call throws', async () => {
    getAccessionNameByBarcode.mockRejectedValue(new Error('IPC closed'));
    const user = userEvent.setup();
    render(<Form />);
    await waitFor(() => expect(getPlantBarcodes).toHaveBeenCalled());
    await user.type(input(), 'STL-004');
    expect(
      await screen.findByText("Couldn't look up this plant's accession.")
    ).toBeInTheDocument();
    expect(lastValidation()?.[0]).toBe(false);
    expect(screen.getByTestId('accession')).toHaveTextContent('');
  });

  it('treats an accession of only spaces as none', async () => {
    getAccessionNameByBarcode.mockResolvedValue({ success: true, data: '   ' });
    const user = userEvent.setup();
    render(<Form />);
    await waitFor(() => expect(getPlantBarcodes).toHaveBeenCalled());
    await user.type(input(), 'STL-004');
    expect(
      await screen.findByText(/No accession for this plant/)
    ).toBeInTheDocument();
    expect(screen.getByTestId('accession')).toHaveTextContent('');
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

  it('fails when loading the plants throws', async () => {
    getPlantBarcodes.mockRejectedValue(new Error('IPC closed'));
    const user = userEvent.setup();
    render(<Form />);
    await user.type(input(), 'STL-004');
    expect(
      await screen.findByText(/Couldn't load the accession file's plants/)
    ).toBeInTheDocument();
    expect(screen.getByTestId('plant-barcode-retry')).toBeInTheDocument();
    expect(lastValidation()?.[0]).toBe(false);
  });

  it("never checks a barcode against the previous file's plants", async () => {
    // File A's plants arrive only after the switch to file B.
    let finishA: (r: unknown) => void = () => undefined;
    getPlantBarcodes.mockImplementation((id: string) =>
      id === 'acc-A'
        ? new Promise((resolve) => {
            finishA = resolve;
          })
        : Promise.resolve({ success: true, data: ['B-1'] })
    );
    getAccessionNameByBarcode.mockResolvedValue({ success: true, data: 'Bee' });
    const user = userEvent.setup();
    const { rerender } = render(<Form accessionId="acc-A" />);
    rerender(<Form accessionId="acc-B" />);
    await waitFor(() => expect(getPlantBarcodes).toHaveBeenCalledWith('acc-B'));
    await act(async () => finishA({ success: true, data: ['A-1'] }));

    await user.type(input(), 'a-1');
    expect(
      await screen.findByText('Barcode not found in accession file')
    ).toBeInTheDocument();
    expect(input()).toHaveValue('a-1');

    await user.clear(input());
    await user.type(input(), 'b-1');
    await waitFor(() => expect(input()).toHaveValue('B-1'));
    await waitFor(() =>
      expect(screen.getByTestId('accession')).toHaveTextContent('Bee')
    );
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

describe('findFileBarcode', () => {
  it('prefers the exact spelling when the file has two differing only in case', () => {
    expect(findFileBarcode(['MIX-1', 'mix-1'], 'mix-1')).toBe('mix-1');
    expect(findFileBarcode(['MIX-1', 'mix-1'], 'MIX-1')).toBe('MIX-1');
  });

  it("returns the file's spelling for a match differing only in case", () => {
    expect(findFileBarcode(['STL-004'], 'stl-004')).toBe('STL-004');
  });

  it('returns nothing for a barcode not in the file', () => {
    expect(findFileBarcode(['STL-004'], 'STL-0040')).toBeUndefined();
  });
});
