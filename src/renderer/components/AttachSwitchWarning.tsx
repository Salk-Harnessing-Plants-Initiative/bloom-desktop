/**
 * Shown before an experiment that already uses an accession file is switched to another
 * one. Saved scans keep their accessions; the scanned plants the new file leaves out are
 * listed in a small scrolling box, since they can't be scanned again in this experiment.
 */

import type { AttachSwitchCheck } from '../../types/experiment-attach';

interface AttachSwitchWarningProps {
  check: AttachSwitchCheck & { currentFile: { id: string; name: string } };
  newFileName: string;
  onSwitch: () => void;
  onCancel: () => void;
}

export function AttachSwitchWarning({
  check,
  newFileName,
  onSwitch,
  onCancel,
}: AttachSwitchWarningProps) {
  const { currentFile, missingPlants } = check;
  return (
    <div
      role="alertdialog"
      aria-label="Switch accession file"
      data-testid="attach-switch-warning"
      className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2"
    >
      <p>
        This experiment uses <strong>{currentFile.name}</strong>. Switch to{' '}
        <strong>{newFileName}</strong>?
      </p>
      {missingPlants.length > 0 && (
        <div>
          <p className="mb-1">
            Scanned plants missing from {newFileName} ({missingPlants.length}):
          </p>
          <ul
            data-testid="attach-switch-missing"
            aria-label={`Scanned plants missing from ${newFileName}`}
            className="max-h-24 overflow-y-auto rounded border border-amber-200 bg-white px-2 py-1 font-mono text-[11px] text-gray-800"
          >
            {missingPlants.map((barcode) => (
              <li key={barcode}>{barcode}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex justify-center gap-2">
        <button
          type="button"
          onClick={onSwitch}
          className="p-2 rounded-md bg-amber-200 text-sm font-medium text-amber-900 hover:bg-amber-100 border border-amber-300"
        >
          Switch file
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="p-2 rounded-md bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 border border-gray-300"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
