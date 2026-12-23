/**
 * Plate assignment grid — editable in both auto-fill and manual modes
 * (design.md Decision 3, point 1): auto-fill pre-populates, it never
 * locks a field read-only. Renders one section per scanner.
 *
 * During a scan every field is locked, and, once the session's own plates
 * are known, shows those: what the running scan is using.
 */
import type { PlateAssignment, ScanSessionJob } from '../../../types/graviscan';
import { getPlateLabel } from '../../../types/graviscan';
import { SCAN_LOCKED_HINT } from '../../graviscan/scan-lock';

export interface ScanFormSectionProps {
  scannerIds: string[];
  scannerLabels: Record<string, string>;
  assignmentsByScanner: Record<string, PlateAssignment[]>;
  isGraviMetadata: boolean;
  waveMissingMetadata: boolean;
  waveLinkedButEmpty: boolean;
  loadError: string | null;
  saveError: string | null;
  updateField: (
    scannerId: string,
    plateIndex: string,
    field: 'plantBarcode' | 'transplantDate' | 'customNote',
    value: string | null
  ) => void;
  toggleSelected: (scannerId: string, plateIndex: string) => void;
  /** A scan is starting or running: nothing can be edited. */
  locked?: boolean;
  /** The running session's plates, keyed `scannerId:plateIndex`; shown
   * instead of the page's own while locked. */
  sessionJobs?: Record<string, ScanSessionJob> | null;
}

/** What a plate row shows: the session's copy while locked, if known. */
function shownPlate(
  plate: PlateAssignment,
  scannerId: string,
  sessionJobs: Record<string, ScanSessionJob> | null | undefined
): PlateAssignment {
  if (!sessionJobs) return plate;
  const job = sessionJobs[`${scannerId}:${plate.plateIndex}`];
  // Not part of the running scan: shown empty, so the page's values for it
  // can't be read as the scan's.
  if (!job) {
    return {
      plateIndex: plate.plateIndex,
      plantBarcode: null,
      transplantDate: null,
      customNote: null,
      selected: false,
    };
  }
  return {
    plateIndex: plate.plateIndex,
    plantBarcode: job.plantBarcode,
    transplantDate: job.transplantDate,
    customNote: job.customNote,
    selected: true,
  };
}

export function ScanFormSection({
  scannerIds,
  scannerLabels,
  assignmentsByScanner,
  isGraviMetadata,
  waveMissingMetadata,
  waveLinkedButEmpty,
  loadError,
  saveError,
  updateField,
  toggleSelected,
  locked = false,
  sessionJobs = null,
}: ScanFormSectionProps) {
  const lockProps = locked
    ? { disabled: true, title: SCAN_LOCKED_HINT }
    : { disabled: false };
  return (
    <div className="space-y-4">
      {loadError && (
        <div
          data-testid="plate-load-error"
          className="bg-red-50 border border-red-500 text-red-800 rounded p-2 text-sm"
        >
          {loadError}
        </div>
      )}
      {saveError && (
        <div
          data-testid="plate-save-error"
          className="bg-red-50 border border-red-500 text-red-800 rounded p-2 text-sm"
        >
          Failed to save: {saveError}
        </div>
      )}
      {waveMissingMetadata && (
        <div className="bg-gray-50 border border-gray-300 text-gray-700 rounded p-2 text-sm">
          No metadata linked for this wave — enter plate info manually.
        </div>
      )}
      {waveLinkedButEmpty && (
        <div className="bg-amber-50 border border-amber-300 text-amber-800 rounded p-2 text-sm">
          This wave&apos;s linked accession has no plates — enter plate info
          manually.
        </div>
      )}
      {isGraviMetadata && !waveLinkedButEmpty && (
        <div className="text-sm text-gray-500">
          Auto-filled from linked metadata.
        </div>
      )}

      {scannerIds.map((scannerId) => (
        <div key={scannerId} data-testid={`scan-form-scanner-${scannerId}`}>
          <div className="font-semibold">
            {scannerLabels[scannerId] ?? scannerId}
          </div>
          <div className="flex items-center gap-2 text-xs font-medium text-gray-500 uppercase tracking-wide px-1">
            <span className="w-4" aria-hidden="true" />
            <span className="w-10">Plate</span>
            <span className="flex-1">Plant Barcode</span>
            <span className="flex-1">Transplant Date</span>
            <span className="flex-1">Custom Note</span>
          </div>
          <div className="space-y-2">
            {(assignmentsByScanner[scannerId] || []).map((pagePlate) => {
              const plate = locked
                ? shownPlate(pagePlate, scannerId, sessionJobs)
                : pagePlate;
              const inputId = `${scannerId}-${plate.plateIndex}-barcode`;
              return (
                <div key={plate.plateIndex} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="w-4"
                    checked={plate.selected}
                    {...lockProps}
                    onChange={() => toggleSelected(scannerId, plate.plateIndex)}
                    aria-label={`${getPlateLabel(plate.plateIndex)} selected`}
                  />
                  <span className="w-10">
                    {getPlateLabel(plate.plateIndex)}
                  </span>
                  <label htmlFor={inputId} className="sr-only">
                    Plant Barcode
                  </label>
                  <input
                    id={inputId}
                    type="text"
                    className="flex-1 min-w-0"
                    {...lockProps}
                    value={plate.plantBarcode ?? ''}
                    onChange={(e) =>
                      updateField(
                        scannerId,
                        plate.plateIndex,
                        'plantBarcode',
                        e.target.value || null
                      )
                    }
                  />
                  <input
                    type="date"
                    className="flex-1 min-w-0"
                    aria-label="Transplant Date"
                    {...lockProps}
                    value={plate.transplantDate ?? ''}
                    onChange={(e) =>
                      updateField(
                        scannerId,
                        plate.plateIndex,
                        'transplantDate',
                        e.target.value || null
                      )
                    }
                  />
                  <input
                    type="text"
                    className="flex-1 min-w-0"
                    aria-label="Custom Note"
                    {...lockProps}
                    value={plate.customNote ?? ''}
                    onChange={(e) =>
                      updateField(
                        scannerId,
                        plate.plateIndex,
                        'customNote',
                        e.target.value || null
                      )
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
