/**
 * Attaching an accession file to an experiment that already uses another one waits for
 * a yes: the warning names both files, how many plants were scanned, and the scanned
 * plants the new file leaves out. An experiment without a file is attached at once.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { AttachAccessionSection } from '../../../src/renderer/components/AttachAccessionSection';
import { WaveMetadataLinksProvider } from '../../../src/renderer/contexts/WaveMetadataLinksContext';

const EXPERIMENTS = [{ id: 'exp-1', name: 'STL Soy' }];
const ACCESSIONS = [
  { id: 'acc-1', name: 'STL_soy.xlsx' },
  { id: 'acc-2', name: 'STL_soy_v2.xlsx' },
];

let attachAccession: ReturnType<typeof vi.fn>;
let checkAttachSwitch: ReturnType<typeof vi.fn>;

const switchCheck = (missingPlants: string[], scannedPlants = 48) => ({
  success: true,
  data: {
    currentFile: { id: 'acc-1', name: 'STL_soy.xlsx' },
    scannedPlants,
    missingPlants,
  },
});

beforeEach(() => {
  attachAccession = vi.fn().mockResolvedValue({ success: true });
  checkAttachSwitch = vi
    .fn()
    .mockResolvedValue(switchCheck(['STL-007', 'STL-012', 'STL-031']));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = (global.window as any).electron.database;
  db.experiments = {
    attachAccession,
    checkAttachSwitch,
    listGraviMetadata: vi.fn().mockResolvedValue({ success: true, data: [] }),
  };
  db.graviPlateAccessions = {
    listFiles: vi.fn().mockResolvedValue({ success: true, data: [] }),
  };
});

async function chooseAndAttach(accession = 'acc-2') {
  const user = userEvent.setup();
  const onAttached = vi.fn();
  render(
    <WaveMetadataLinksProvider>
      <AttachAccessionSection
        experiments={EXPERIMENTS}
        accessions={ACCESSIONS}
        describe={(e) => e.name}
        onAttached={onAttached}
      />
    </WaveMetadataLinksProvider>
  );
  await user.selectOptions(
    screen.getByLabelText('Select Experiment:'),
    'exp-1'
  );
  await user.selectOptions(
    screen.getByLabelText('Select Accession File:'),
    accession
  );
  await user.click(screen.getByRole('button', { name: 'Attach Accession' }));
  return { user, onAttached };
}

describe('AttachAccessionSection: switching an experiment to another file', () => {
  it('warns, naming both files and the scanned plants left out, and attaches only on Switch', async () => {
    const { user, onAttached } = await chooseAndAttach();
    const warning = await screen.findByTestId('attach-switch-warning');
    expect(warning).toHaveTextContent(
      'This experiment uses STL_soy.xlsx. Switch to STL_soy_v2.xlsx?'
    );
    expect(warning).toHaveTextContent(
      'Scanned plants missing from STL_soy_v2.xlsx (3):'
    );
    expect(
      within(screen.getByTestId('attach-switch-missing'))
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual(['STL-007', 'STL-012', 'STL-031']);
    expect(checkAttachSwitch).toHaveBeenCalledWith('exp-1', 'acc-2');
    expect(attachAccession).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Attach Accession' })
    ).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Switch file' }));
    await waitFor(() =>
      expect(attachAccession).toHaveBeenCalledWith('exp-1', 'acc-2')
    );
    expect(onAttached).toHaveBeenCalled();
    expect(
      screen.queryByTestId('attach-switch-warning')
    ).not.toBeInTheDocument();
  });

  it('attaches nothing on Cancel', async () => {
    const { user } = await chooseAndAttach();
    await screen.findByTestId('attach-switch-warning');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByTestId('attach-switch-warning')
    ).not.toBeInTheDocument();
    expect(attachAccession).not.toHaveBeenCalled();
  });

  it('lists every missing plant in the scrolling box', async () => {
    checkAttachSwitch.mockResolvedValue(
      switchCheck(Array.from({ length: 40 }, (_, i) => `P-${i + 1}`))
    );
    await chooseAndAttach();
    const box = await screen.findByTestId('attach-switch-missing');
    expect(within(box).getAllByRole('listitem')).toHaveLength(40);
    expect(box).toHaveClass('overflow-y-auto');
  });

  it('shows no list when the new file has every scanned plant', async () => {
    checkAttachSwitch.mockResolvedValue(switchCheck([], 5));
    await chooseAndAttach();
    await screen.findByTestId('attach-switch-warning');
    expect(
      screen.queryByTestId('attach-switch-missing')
    ).not.toBeInTheDocument();
  });

  it('attaches at once when the experiment has no file', async () => {
    checkAttachSwitch.mockResolvedValue({
      success: true,
      data: { currentFile: null, scannedPlants: 0, missingPlants: [] },
    });
    await chooseAndAttach();
    await waitFor(() =>
      expect(attachAccession).toHaveBeenCalledWith('exp-1', 'acc-2')
    );
    expect(
      screen.queryByTestId('attach-switch-warning')
    ).not.toBeInTheDocument();
  });

  it('attaches at once, with no warning, when the experiment already uses the chosen file', async () => {
    checkAttachSwitch.mockResolvedValue({
      success: true,
      data: {
        currentFile: { id: 'acc-2', name: 'STL_soy_v2.xlsx' },
        scannedPlants: 48,
        missingPlants: [],
      },
    });
    await chooseAndAttach('acc-2');
    await waitFor(() =>
      expect(attachAccession).toHaveBeenCalledWith('exp-1', 'acc-2')
    );
    expect(
      screen.queryByTestId('attach-switch-warning')
    ).not.toBeInTheDocument();
  });

  it('attaches nothing, and says why, when the check fails', async () => {
    checkAttachSwitch.mockResolvedValue({
      success: false,
      error: 'database is locked',
    });
    await chooseAndAttach();
    expect(
      await screen.findByText(
        "Couldn't check the experiment's current accession file (database is locked), so nothing was attached."
      )
    ).toBeInTheDocument();
    expect(attachAccession).not.toHaveBeenCalled();
  });
});
