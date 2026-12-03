/**
 * Shown before an experiment that already uses an accession file is switched to another
 * one: nothing is deleted and saved scans keep their accessions, but future scans look
 * plants up in the new file, so scanned plants it leaves out are named.
 */

import type { AttachSwitchCheck } from '../../types/experiment-attach';

/** How many left-out plants are named before "and N more". */
const MAX_PLANTS_LISTED = 10;

interface AttachSwitchWarningProps {
  check: AttachSwitchCheck & { currentFile: { id: string; name: string } };
  newFileName: string;
  onSwitch: () => void;
  onCancel: () => void;
}

const plants = (n: number) => `${n} ${n === 1 ? 'plant' : 'plants'}`;

export function AttachSwitchWarning({
  check,
  newFileName,
  onSwitch,
  onCancel,
}: AttachSwitchWarningProps) {
  const { currentFile, scannedPlants, missingPlants } = check;
  const listed = missingPlants.slice(0, MAX_PLANTS_LISTED);
  const more = missingPlants.length - listed.length;
  return (
    <div
      role="alertdialog"
      aria-label="Switch accession file"
      data-testid="attach-switch-warning"
      className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2"
    >
      <p>
        <strong>This experiment already uses {currentFile.name}.</strong>{' '}
        Attaching {newFileName} switches it to the new file for future scans.
        Nothing is deleted
        {scannedPlants > 0
          ? `, and the ${plants(scannedPlants)} already scanned keep their saved accessions.`
          : ', and no plants have been scanned yet.'}
      </p>
      {missingPlants.length > 0 && (
        <p data-testid="attach-switch-missing">
          <strong>
            {missingPlants.length === 1
              ? '1 scanned plant isn’t'
              : `${missingPlants.length} scanned plants aren’t`}{' '}
            in {newFileName}:
          </strong>{' '}
          {listed.join(', ')}
          {more > 0 ? `, and ${more} more` : ''}.
        </p>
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
