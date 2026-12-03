/**
 * Unit tests: MetadataForm clears wave number and plant age when the operator
 * moves from one experiment to another, or to none (#407), and keeps values
 * typed before the first experiment is chosen.
 * ExperimentChooser is replaced by a stub, so the test drives the experiment
 * change directly instead of going through the IPC-backed dropdown.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { ScanMetadata } from '../../../src/components/MetadataForm';

vi.mock('../../../src/renderer/components/ExperimentChooser', () => ({
  ExperimentChooser: ({
    onExperimentChange,
  }: {
    onExperimentChange: (id: string | null) => void;
  }) => (
    <div>
      <button onClick={() => onExperimentChange('exp-A')}>choose A</button>
      <button onClick={() => onExperimentChange('exp-B')}>choose B</button>
      <button onClick={() => onExperimentChange(null)}>choose none</button>
    </div>
  ),
}));
vi.mock('../../../src/renderer/components/PhenotyperChooser', () => ({
  PhenotyperChooser: () => <div />,
}));
const barcodeInput = vi.hoisted(() => ({
  onAccessionNameFound: null as ((name: string | null) => void) | null,
}));
vi.mock('../../../src/components/PlantBarcodeInput', () => ({
  PlantBarcodeInput: (props: {
    onAccessionNameFound?: (name: string | null) => void;
  }) => {
    barcodeInput.onAccessionNameFound = props.onAccessionNameFound ?? null;
    return <div />;
  },
}));

import { MetadataForm } from '../../../src/components/MetadataForm';

const filled: ScanMetadata = {
  phenotyper: 'ph-1',
  experimentId: 'exp-A',
  waveNumber: '2',
  plantAgeDays: '12',
  plantQrCode: 'Daisy_1',
  accessionName: 'Daisy',
};

function renderForm(values: ScanMetadata = filled) {
  const onChange = vi.fn();
  render(<MetadataForm values={values} onChange={onChange} />);
  return onChange;
}

describe('MetadataForm experiment change (#407)', () => {
  it('clears wave number and plant age when a different experiment is chosen', () => {
    const onChange = renderForm();
    fireEvent.click(screen.getByText('choose B'));
    expect(onChange).toHaveBeenCalledWith({
      ...filled,
      experimentId: 'exp-B',
      waveNumber: '',
      plantAgeDays: '',
      plantQrCode: '',
      accessionName: '',
    });
  });

  it('keeps wave number and plant age when the same experiment is chosen again', () => {
    const onChange = renderForm();
    fireEvent.click(screen.getByText('choose A'));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        experimentId: 'exp-A',
        waveNumber: '2',
        plantAgeDays: '12',
        plantQrCode: '',
        accessionName: '',
      })
    );
  });

  it('clears wave number and plant age when "Choose an experiment" is picked', () => {
    const onChange = renderForm();
    fireEvent.click(screen.getByText('choose none'));
    expect(onChange).toHaveBeenCalledWith({
      ...filled,
      experimentId: '',
      waveNumber: '',
      plantAgeDays: '',
      plantQrCode: '',
      accessionName: '',
    });
  });

  it('keeps wave number and plant age typed before the first experiment is chosen', () => {
    const onChange = renderForm({ ...filled, experimentId: '' });
    fireEvent.click(screen.getByText('choose A'));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        experimentId: 'exp-A',
        waveNumber: '2',
        plantAgeDays: '12',
      })
    );
  });
});

describe('MetadataForm accession from the barcode check (#526)', () => {
  type Update = (latest: ScanMetadata) => ScanMetadata;
  /** The update the form sent: applied to `latest`, as Capture Scan's state does. */
  const applied = (onChange: ReturnType<typeof vi.fn>, latest: ScanMetadata) =>
    (onChange.mock.calls.at(-1)![0] as Update)(latest);

  it('sets the accession on the latest values, leaving every other field as it is now', () => {
    const onChange = renderForm();
    barcodeInput.onAccessionNameFound!('Col-0');
    // Since the last render, the page cleared the wave and age (an idle reset):
    // the accession update must not bring them back.
    const latest = { ...filled, waveNumber: '', plantAgeDays: '' };
    expect(applied(onChange, latest)).toEqual({
      ...latest,
      accessionName: 'Col-0',
    });
  });

  it('clears the accession on the latest values', () => {
    const onChange = renderForm();
    barcodeInput.onAccessionNameFound!(null);
    const latest = { ...filled, phenotyper: 'ph-2' };
    expect(applied(onChange, latest)).toEqual({
      ...latest,
      accessionName: '',
    });
  });

  it('changes nothing when the accession is already the one shown', () => {
    const onChange = renderForm();
    barcodeInput.onAccessionNameFound!('Daisy');
    expect(applied(onChange, filled)).toBe(filled);
  });

  it('is always read-only: the accession only comes from the barcode', () => {
    renderForm({ ...filled, accessionName: '' });
    expect(screen.getByLabelText('Accession')).toHaveAttribute('readonly');
  });
});
