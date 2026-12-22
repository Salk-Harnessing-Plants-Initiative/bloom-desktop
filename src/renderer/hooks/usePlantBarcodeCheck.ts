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
    'No accession for this plant in the accession file. Add it on the Accessions page, then scan again.',
  lookupFailed: "Couldn't look up this plant's accession.",
} as const;

export interface PlantBarcodeList {
  barcodes: string[];
  state: BarcodeListState;
  retry: () => void;
}

/** One shared empty list, so a list that is still loading doesn't rerun the check. */
const NO_BARCODES: string[] = [];

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'Unknown error';

/** The plant barcodes of one accession file, with the load's state and a retry. */
export function usePlantBarcodeList(
  accessionId: string | null
): PlantBarcodeList {
  // The file the list belongs to: until it matches `accessionId`, the list is
  // still loading, so a previous file's barcodes are never used for this one.
  const [loaded, setLoaded] = useState<{
    accessionId: string;
    barcodes: string[];
    failed: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setLoaded(null);
    if (!accessionId) return;
    let current = true;
    const finish = (barcodes: string[], failed: boolean) => {
      if (current) setLoaded({ accessionId, barcodes, failed });
    };
    window.electron.database.accessions
      .getPlantBarcodes(accessionId)
      .then((result) => {
        if (result.success && result.data) return finish(result.data, false);
        console.error(
          '[PlantBarcode] Failed to load plant barcodes:',
          result.error ?? 'Unknown error'
        );
        finish(NO_BARCODES, true);
      })
      .catch((error: unknown) => {
        console.error(
          '[PlantBarcode] Failed to load plant barcodes:',
          errorText(error)
        );
        finish(NO_BARCODES, true);
      });
    return () => {
      current = false;
    };
  }, [accessionId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  if (!accessionId || loaded?.accessionId !== accessionId) {
    return { barcodes: NO_BARCODES, state: 'loading', retry };
  }
  return {
    barcodes: loaded.barcodes,
    state: loaded.failed ? 'failed' : 'loaded',
    retry,
  };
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

export interface PlantBarcodeCheck {
  /** The message to show under the barcode, if any. */
  error: string | null;
  /** Set when the accession lookup failed: tries it again. */
  retryLookup: (() => void) | null;
}

/** Checks the barcode and finds its accession. */
export function usePlantBarcodeCheck({
  value,
  experimentId,
  accessionId,
  list,
  onChange,
  onAccessionNameFound,
  onValidationChange,
}: PlantBarcodeCheckOptions): PlantBarcodeCheck {
  const [error, setError] = useState<string | null>(null);
  const [lookupAttempt, setLookupAttempt] = useState(0);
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

    // The accession shown always belongs to the barcode now in the field.
    onAccessionNameFound?.(null);

    const match =
      accessionId && typed && state === 'loaded'
        ? findFileBarcode(barcodes, typed)
        : undefined;
    if (match !== undefined && match !== value) {
      // Take the file's spelling; the check runs again for it.
      onChange(match);
      return;
    }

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
    const lookupFailed = (reason: string) => {
      console.error('[PlantBarcode] Failed to look up accession name:', reason);
      if (current) report(BARCODE_MESSAGES.lookupFailed);
    };
    window.electron.database.accessions
      .getAccessionNameByBarcode(match, experimentId)
      .then((result) => {
        if (!current) return;
        if (!result.success) {
          return lookupFailed(result.error ?? 'Unknown error');
        }
        const name = result.data?.trim() || null;
        onAccessionNameFound?.(name);
        if (!name) report(BARCODE_MESSAGES.noAccession);
      })
      .catch((err: unknown) => lookupFailed(errorText(err)));
    return () => {
      current = false;
    };
  }, [value, experimentId, accessionId, barcodes, state, lookupAttempt]);

  const retryLookup = useCallback(() => setLookupAttempt((n) => n + 1), []);
  return {
    error,
    retryLookup: error === BARCODE_MESSAGES.lookupFailed ? retryLookup : null,
  };
}
