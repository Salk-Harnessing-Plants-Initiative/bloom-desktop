import { useCallback, useMemo, useState } from 'react';
import {
  createPlateAssignments,
  DEFAULT_SCAN_DURATION_MINUTES,
  DEFAULT_SCAN_INTERVAL_MINUTES,
  MAX_SCAN_DURATION_MINUTES,
  MAX_SCAN_INTERVAL_MINUTES,
  MIN_SCAN_DURATION_MINUTES,
  MIN_SCAN_INTERVAL_MINUTES,
  type ScannerPanelState,
} from '../../types/graviscan';
import type { CadenceEstimatorInput } from '../utils/cadenceEstimator';

export interface UseContinuousModeParams {
  scannerStates: ScannerPanelState[];
  dpi: number;
  regionMm: { width: number; height: number };
}

export interface UseContinuousModeResult {
  isContinuous: boolean;
  setIsContinuous: (value: boolean) => void;
  /** Minutes between cycles; `null` while the field is empty. */
  intervalMinutes: number | null;
  setIntervalMinutes: (value: number | null) => void;
  /** Minutes the continuous scan runs for; `null` while the field is empty. */
  durationMinutes: number | null;
  setDurationMinutes: (value: number | null) => void;
  /** Why Start Scan can't be pressed with this timing, or `null`. A
   * continuous scan needs a whole-minute interval of 3–120 and duration of
   * 1–1,440 (the rig's limits); a single scan needs neither. Checked before
   * `startScan()` is ever called; the main process checks again. */
  validate: () => string | null;
  cadenceContext: CadenceEstimatorInput;
}

export const ENTER_TIMING_MESSAGE =
  'Enter an interval and a duration (in minutes) to start a continuous scan, or untick Continuous scan to scan once.';
export const INTERVAL_RANGE_MESSAGE = `Interval must be a whole number of minutes from ${MIN_SCAN_INTERVAL_MINUTES} to ${MAX_SCAN_INTERVAL_MINUTES}.`;
export const DURATION_RANGE_MESSAGE = `Duration must be a whole number of minutes from ${MIN_SCAN_DURATION_MINUTES} to 1,440 (24 hours).`;

/** The rig's own keys, so a station moved from the rig keeps its values. */
const INTERVAL_STORAGE_KEY = 'graviscan:scanInterval';
const DURATION_STORAGE_KEY = 'graviscan:scanDuration';

function isWholeBetween(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

const isValidInterval = (value: number) =>
  isWholeBetween(value, MIN_SCAN_INTERVAL_MINUTES, MAX_SCAN_INTERVAL_MINUTES);
const isValidDuration = (value: number) =>
  isWholeBetween(value, MIN_SCAN_DURATION_MINUTES, MAX_SCAN_DURATION_MINUTES);

/** The stored value if it's one the page would accept, else the default. */
function loadMinutes(
  key: string,
  isValid: (value: number) => boolean,
  fallback: number
): number {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return typeof stored === 'number' && isValid(stored) ? stored : fallback;
  } catch {
    return fallback;
  }
}

/** A setter that also remembers each valid value on this machine. */
function useRememberedMinutes(
  key: string,
  isValid: (value: number) => boolean,
  fallback: number
): [number | null, (value: number | null) => void] {
  const [value, setValue] = useState<number | null>(() =>
    loadMinutes(key, isValid, fallback)
  );
  const set = useCallback(
    (next: number | null) => {
      setValue(next);
      if (next !== null && isValid(next)) {
        localStorage.setItem(key, JSON.stringify(next));
      }
    },
    [key, isValid]
  );
  return [value, set];
}

/**
 * Continuous/interval scan form state for the Capture Scan screen.
 * `cadenceContext.platesPerScanner` is derived from each assigned
 * scanner's real `gridMode` (design.md Decision 7) — the worst case
 * (max) across scanners, not a hardcoded constant.
 */
export function useContinuousMode(
  params: UseContinuousModeParams
): UseContinuousModeResult {
  const { scannerStates, dpi, regionMm } = params;

  // Continuous every time the page opens; the timing is the last used on
  // this machine, else the rig's defaults.
  const [isContinuous, setIsContinuous] = useState(true);
  const [intervalMinutes, setIntervalMinutes] = useRememberedMinutes(
    INTERVAL_STORAGE_KEY,
    isValidInterval,
    DEFAULT_SCAN_INTERVAL_MINUTES
  );
  const [durationMinutes, setDurationMinutes] = useRememberedMinutes(
    DURATION_STORAGE_KEY,
    isValidDuration,
    DEFAULT_SCAN_DURATION_MINUTES
  );

  const validate = useCallback((): string | null => {
    if (!isContinuous) return null;
    if (intervalMinutes === null || durationMinutes === null) {
      return ENTER_TIMING_MESSAGE;
    }
    if (!isValidInterval(intervalMinutes)) return INTERVAL_RANGE_MESSAGE;
    if (!isValidDuration(durationMinutes)) return DURATION_RANGE_MESSAGE;
    return null;
  }, [isContinuous, intervalMinutes, durationMinutes]);

  const cadenceContext = useMemo<CadenceEstimatorInput>(() => {
    const platesPerScanner = scannerStates.length
      ? Math.max(
          ...scannerStates.map(
            (s) =>
              createPlateAssignments(s.gridMode as '2grid' | '4grid').length
          )
        )
      : 0;
    return {
      platesPerScanner,
      scannerCount: scannerStates.length,
      dpi,
      regionMm,
    };
  }, [scannerStates, dpi, regionMm]);

  return {
    isContinuous,
    setIsContinuous,
    intervalMinutes,
    setIntervalMinutes,
    durationMinutes,
    setDurationMinutes,
    validate,
    cadenceContext,
  };
}
