import { useCallback, useMemo, useState } from 'react';
import {
  createPlateAssignments,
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
   * continuous scan needs an interval and a duration, both more than 0
   * (a duration of 0 would mean zero cycles); a single scan needs neither.
   * Checked before `startScan()` is ever called. */
  validate: () => string | null;
  cadenceContext: CadenceEstimatorInput;
}

export const ENTER_TIMING_MESSAGE =
  'Enter an interval and a duration (in minutes) to start a continuous scan.';
export const POSITIVE_TIMING_MESSAGE =
  'Interval and duration must be more than 0 minutes.';

function isPositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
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

  // Continuous by default; the operator types the timing each time.
  const [isContinuous, setIsContinuous] = useState(true);
  const [intervalMinutes, setIntervalMinutes] = useState<number | null>(null);
  const [durationMinutes, setDurationMinutes] = useState<number | null>(null);

  const validate = useCallback((): string | null => {
    if (!isContinuous) return null;
    if (intervalMinutes === null || durationMinutes === null) {
      return ENTER_TIMING_MESSAGE;
    }
    if (!isPositive(intervalMinutes) || !isPositive(durationMinutes)) {
      return POSITIVE_TIMING_MESSAGE;
    }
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
