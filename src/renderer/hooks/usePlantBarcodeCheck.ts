/**
 * Capture Scan's plant barcode check (#526, #475).
 *
 * - `usePlantBarcodeList` loads the barcodes of the experiment's accession file, and
 *   keeps "loading", "failed" and "loaded" apart, so neither a slow nor a failed load
 *   lets a barcode through.
 * - `usePlantBarcodeCheck` checks the typed barcode against that list, ignoring case,
 *   changes it to the file's spelling, and looks up the plant's accession. The barcode
 *   only passes once its accession is known, so a scan can't be saved without one.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export type BarcodeListState = 'loading' | 'failed' | 'loaded';

export const BARCODE_MESSAGES = {
  noFile: 'Accession file required',
  loading: "Loading the accession file's plants...",
  loadFailed: "Couldn't load the accession file's plants.",
  emptyFile: 'This accession file has no plants.',
  notFound: 'Barcode not found in accession file',
  noAccession:
    "No accession found for this plant in the experiment's accession file.",
} as const;

export interface PlantBarcodeList {
  barcodes: string[];
  state: BarcodeListState;
  retry: () => void;
}

/** The plant barcodes of one accession file, with the load's state and a retry. */
export function usePlantBarcodeList(
  accessionId: string | null
): PlantBarcodeList {
  const [barcodes, setBarcodes] = useState<string[]>([]);
  const [state, setState] = useState<BarcodeListState>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setBarcodes([]);
    if (!accessionId) return;
    let current = true;
    setState('loading');
    window.electron.database.accessions
      .getPlantBarcodes(accessionId)
      .then((result) => {
        if (!current) return;
        if (result.success && result.data) {
          setBarcodes(result.data);
          setState('loaded');
        } else {
          setState('failed');
        }
      })
      .catch((error: unknown) => {
        console.error(
          '[PlantBarcode] Failed to load plant barcodes:',
          error instanceof Error ? error.message : 'Unknown error'
        );
        if (current) setState('failed');
      });
    return () => {
      current = false;
    };
  }, [accessionId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { barcodes, state, retry };
}

/** The file's barcode for `typed`: an exact match first, then one differing in case. */
export function findFileBarcode(
  barcodes: readonly string[],
  typed: string
): string | undefined {
  if (barcodes.includes(typed)) return typed;
  const key = typed.toLowerCase();
  return barcodes.find((b) => b.toLowerCase() === key);
}

export interface PlantBarcodeCheckOptions {
  value: string;
  experimentId: string | null;
  accessionId: string | null;
  list: Pick<PlantBarcodeList, 'barcodes' | 'state'>;
  /** Called to replace the typed barcode with the file's spelling. */
  onChange: (barcode: string) => void;
  onAccessionNameFound?: (accessionName: string | null) => void;
  onValidationChange?: (isValid: boolean, error?: string) => void;
}

/** Checks the barcode and finds its accession; returns the message to show, if any. */
export function usePlantBarcodeCheck({
  value,
  experimentId,
  accessionId,
  list,
  onChange,
  onAccessionNameFound,
  onValidationChange,
}: PlantBarcodeCheckOptions): string | null {
  const [error, setError] = useState<string | null>(null);
  // Callbacks are read through a ref: the check reruns when the barcode or the file
  // changes, not when a parent passes a new function.
  const callbacks = useRef({
    onChange,
    onAccessionNameFound,
    onValidationChange,
  });
  callbacks.current = { onChange, onAccessionNameFound, onValidationChange };

  const { barcodes, state } = list;

  useEffect(() => {
    let current = true;
    const { onChange, onAccessionNameFound, onValidationChange } =
      callbacks.current;
    const report = (message: string | null) => {
      setError(message);
      onValidationChange?.(message === null, message ?? undefined);
    };
    const typed = value.trim();

    const match =
      accessionId && typed && state === 'loaded'
        ? findFileBarcode(barcodes, typed)
        : undefined;
    if (match !== undefined && match !== value) {
      // Take the file's spelling; the check runs again for it.
      onChange(match);
      return;
    }

    // The accession shown always belongs to the barcode now in the field.
    onAccessionNameFound?.(null);
    if (!accessionId) return report(BARCODE_MESSAGES.noFile);
    // Empty barcode: nothing to check yet (the form requires one separately).
    if (!typed) return report(null);
    if (state === 'loading') return report(BARCODE_MESSAGES.loading);
    if (state === 'failed') return report(BARCODE_MESSAGES.loadFailed);
    if (barcodes.length === 0) return report(BARCODE_MESSAGES.emptyFile);
    if (match === undefined) return report(BARCODE_MESSAGES.notFound);
    if (!experimentId) return report(BARCODE_MESSAGES.noAccession);

    // Found: clear the error while the accession is looked up. Start Scan waits
    // for the accession, so the scan can't start in between.
    report(null);
    window.electron.database.accessions
      .getAccessionNameByBarcode(match, experimentId)
      .then((result) => {
        if (!current) return;
        const name = result.success ? (result.data ?? null) : null;
        onAccessionNameFound?.(name);
        if (!name) report(BARCODE_MESSAGES.noAccession);
      })
      .catch((err: unknown) => {
        console.error(
          '[PlantBarcode] Failed to look up accession name:',
          err instanceof Error ? err.message : 'Unknown error'
        );
        if (current) report(BARCODE_MESSAGES.noAccession);
      });
    return () => {
      current = false;
    };
  }, [value, experimentId, accessionId, barcodes, state]);

  return error;
}
