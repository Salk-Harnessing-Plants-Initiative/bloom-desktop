/**
 * The Capture Scan form while a scan starts or runs: whether it is locked,
 * the hint its controls show, and the running session's own plates. When
 * the scan ends, the timing form keeps that scan's mode and timing, ready
 * for the next wave.
 */
import { useEffect, useRef } from 'react';
import { SCAN_LOCKED_HINT } from '../graviscan/scan-lock';
import type { useContinuousMode } from './useContinuousMode';
import type { useScanSession } from './useScanSession';

type ScanSession = Pick<
  ReturnType<typeof useScanSession>,
  'isScanning' | 'isStarting' | 'sessionSettings'
>;
type TimingSetters = Pick<
  ReturnType<typeof useContinuousMode>,
  'setIsContinuous' | 'setIntervalMinutes' | 'setDurationMinutes'
>;

export function useScanFormLock(
  scanSession: ScanSession,
  { setIsContinuous, setIntervalMinutes, setDurationMinutes }: TimingSetters
) {
  const { isScanning, isStarting, sessionSettings } = scanSession;
  const formLocked = isScanning || isStarting;

  const wasScanningRef = useRef(isScanning);
  useEffect(() => {
    const ended = wasScanningRef.current && !isScanning;
    wasScanningRef.current = isScanning;
    if (!ended || !sessionSettings) return;
    setIsContinuous(sessionSettings.isContinuous);
    if (sessionSettings.isContinuous) {
      setIntervalMinutes(sessionSettings.intervalMinutes);
      setDurationMinutes(sessionSettings.durationMinutes);
    }
  }, [
    isScanning,
    sessionSettings,
    setIsContinuous,
    setIntervalMinutes,
    setDurationMinutes,
  ]);

  return {
    formLocked,
    lockedTitle: formLocked ? SCAN_LOCKED_HINT : undefined,
    sessionJobs: isScanning ? sessionSettings?.jobs : null,
  };
}
