/**
 * Start/Cancel/continuous-mode controls, plus the small set of banners
 * that belong next to those controls: the unified session error (covers
 * the Cancel-rejection case, design.md Decision 1), the continuous-timing
 * message (useContinuousMode.validate()), the predictive cadence
 * warning (design.md Decision 7), the already-accepted reactive
 * `overtime` banner, the abnormal-termination informational banner
 * (design.md Decision 5), and a non-blocking pre-start warning for an
 * unlinked, unfilled wave.
 */
import { useEffect, useState } from 'react';
import type { UseScanSessionResult } from '../../hooks/useScanSession';
import {
  ENTER_TIMING_MESSAGE,
  type UseContinuousModeResult,
} from '../../hooks/useContinuousMode';
import type { UseTestScanResult } from '../../hooks/useTestScan';
import { CadenceWarningBanner } from './CadenceWarningBanner';
import { SCAN_LOCKED_HINT } from '../../graviscan/scan-lock';
import {
  MAX_SCAN_DURATION_MINUTES,
  MAX_SCAN_INTERVAL_MINUTES,
  MIN_SCAN_DURATION_MINUTES,
  MIN_SCAN_INTERVAL_MINUTES,
} from '../../../types/graviscan';

export interface ScanControlSectionProps {
  scanSession: UseScanSessionResult;
  continuousMode: UseContinuousModeResult;
  testScan: UseTestScanResult;
  waveMissingMetadata: boolean;
  anyPlateFilled: boolean;
  /** Why Start Scan can't be pressed yet (a scanner not ready), or null. */
  startBlockedReason: string | null;
}

/** An empty field is missing, not 0. */
function minutesFrom(text: string): number | null {
  return text.trim() === '' ? null : Number(text);
}

function formatOvertime(overtimeMs: number): string {
  const minutes = Math.floor(overtimeMs / 60000);
  const seconds = Math.floor((overtimeMs % 60000) / 1000);
  return `${minutes}m ${seconds}s`;
}

export function ScanControlSection({
  scanSession,
  continuousMode,
  testScan,
  waveMissingMetadata,
  anyPlateFilled,
  startBlockedReason,
}: ScanControlSectionProps) {
  const [isCancelling, setIsCancelling] = useState(false);
  const [overtimeMs, setOvertimeMs] = useState<number | null>(null);

  useEffect(() => {
    const gravi = window.electron.gravi;
    const cleanupOvertime = gravi.onOvertime?.(
      (data: { overtimeMs: number }) => {
        setOvertimeMs(data.overtimeMs);
      }
    );
    return () => cleanupOvertime?.();
  }, []);

  useEffect(() => {
    if (!scanSession.isScanning) setOvertimeMs(null);
  }, [scanSession.isScanning]);

  const intervalError = continuousMode.validate();

  // While a scan starts or runs, the mode and timing are locked and show
  // what the running scan uses (once known); no timing message then.
  const locked = scanSession.isScanning || scanSession.isStarting;
  const lockProps = locked
    ? { disabled: true, title: SCAN_LOCKED_HINT }
    : { disabled: false };
  const running = scanSession.isScanning ? scanSession.sessionSettings : null;
  const shown = running ?? continuousMode;
  const timingMessage = locked ? null : intervalError;

  // Start Scan and Test Scan block each other, including while either is
  // still being set up (#505). Both also wait for a cancel to finish
  // stopping the scanners, which goes on after the scan has stopped.
  const startDisabled =
    !scanSession.canStartScan ||
    scanSession.isScanning ||
    scanSession.isStarting ||
    isCancelling ||
    testScan.isTesting ||
    !!startBlockedReason ||
    !!intervalError;
  const testDisabled =
    testScan.isTesting ||
    scanSession.isScanning ||
    scanSession.isStarting ||
    isCancelling;

  async function handleCancel() {
    setIsCancelling(true);
    try {
      await scanSession.cancelScan();
    } finally {
      setIsCancelling(false);
    }
  }

  return (
    <div className="space-y-3">
      {scanSession.error && (
        <div
          data-testid="scan-session-error"
          className="bg-red-50 border border-red-500 text-red-800 rounded p-2 text-sm"
        >
          {scanSession.error}
        </div>
      )}

      {testScan.error && (
        <div
          data-testid="test-scan-error"
          className="bg-red-50 border border-red-500 text-red-800 rounded p-2 text-sm"
        >
          {testScan.error}
        </div>
      )}

      {startBlockedReason && !scanSession.isScanning && (
        <div
          data-testid="start-blocked-reason"
          className="bg-amber-50 border border-amber-300 text-amber-800 rounded p-2 text-sm"
        >
          {startBlockedReason}
        </div>
      )}

      {timingMessage && (
        <div
          data-testid="timing-message"
          className={
            // A missing value is a prompt; a value out of range is an error.
            timingMessage === ENTER_TIMING_MESSAGE
              ? 'bg-amber-50 border border-amber-300 text-amber-800 rounded p-2 text-sm'
              : 'bg-red-50 border border-red-500 text-red-800 rounded p-2 text-sm'
          }
        >
          {timingMessage}
        </div>
      )}

      {waveMissingMetadata && !anyPlateFilled && (
        <div className="bg-amber-50 border border-amber-300 text-amber-800 rounded p-2 text-sm">
          No plates have been filled in for this wave yet — fill in plate info
          before starting, or proceed if this is intentional.
        </div>
      )}

      {scanSession.abnormalTermination && (
        <div
          data-testid="abnormal-termination-banner"
          className="bg-amber-50 border border-amber-300 text-amber-800 rounded p-2 text-sm"
        >
          A previous scan session for this wave did not finish cleanly — it
          expected {scanSession.abnormalTermination.expectedCycles} cycle
          {scanSession.abnormalTermination.expectedCycles === 1 ? '' : 's'}.
          Check completeness before trusting this wave&apos;s data.
        </div>
      )}

      {/* Only once the timing is complete and valid. */}
      {continuousMode.isContinuous &&
        !locked &&
        !intervalError &&
        continuousMode.intervalMinutes !== null && (
          <CadenceWarningBanner
            cadenceContext={continuousMode.cadenceContext}
            intervalMinutes={continuousMode.intervalMinutes}
          />
        )}

      {scanSession.isScanning && scanSession.totalCycles > 1 && (
        <div
          data-testid="cycle-progress"
          className="bg-blue-50 border border-blue-300 text-blue-900 rounded p-2 text-sm font-semibold"
        >
          Cycle {scanSession.currentCycle} of {scanSession.totalCycles}
        </div>
      )}

      {scanSession.isScanning && scanSession.coordinatorState === 'waiting' && (
        <div
          data-testid="waiting-next-cycle"
          className="bg-blue-50 border border-blue-300 text-blue-900 rounded p-2 text-sm font-semibold"
        >
          Waiting for next cycle...
        </div>
      )}

      {overtimeMs !== null && (
        <div
          data-testid="overtime-banner"
          className="bg-amber-50 border border-amber-300 text-amber-800 rounded p-2 text-sm"
        >
          This cycle is running over — {formatOvertime(overtimeMs)} past the
          configured duration.
        </div>
      )}

      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={shown.isContinuous}
            {...lockProps}
            onChange={(e) => continuousMode.setIsContinuous(e.target.checked)}
          />
          Continuous scan
        </label>
        {shown.isContinuous && (
          <>
            <label className="flex items-center gap-1">
              Interval (minutes)
              <input
                type="number"
                min={MIN_SCAN_INTERVAL_MINUTES}
                max={MAX_SCAN_INTERVAL_MINUTES}
                step={1}
                {...lockProps}
                value={shown.intervalMinutes ?? ''}
                onChange={(e) =>
                  continuousMode.setIntervalMinutes(minutesFrom(e.target.value))
                }
              />
            </label>
            <label className="flex items-center gap-1">
              Duration (minutes)
              <input
                type="number"
                min={MIN_SCAN_DURATION_MINUTES}
                max={MAX_SCAN_DURATION_MINUTES}
                step={1}
                {...lockProps}
                value={shown.durationMinutes ?? ''}
                onChange={(e) =>
                  continuousMode.setDurationMinutes(minutesFrom(e.target.value))
                }
              />
            </label>
          </>
        )}
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void scanSession.startScan()}
          disabled={startDisabled}
          className={`px-6 py-2 rounded-lg font-semibold shadow-sm transition-all ${
            startDisabled
              ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
              : 'bg-green-600 text-white hover:bg-green-700 hover:shadow-md'
          }`}
        >
          Start Scan
        </button>
        <button
          type="button"
          onClick={() => void handleCancel()}
          disabled={!scanSession.isScanning || isCancelling}
          className={`px-6 py-2 rounded-lg font-semibold shadow-sm transition-all ${
            !scanSession.isScanning || isCancelling
              ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
              : 'bg-red-600 text-white hover:bg-red-700 hover:shadow-md'
          }`}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void testScan.testAllScanners()}
          disabled={testDisabled}
          className={`px-6 py-2 rounded-lg font-semibold border transition-all ${
            testDisabled
              ? 'border-gray-300 text-gray-400 cursor-not-allowed'
              : 'border-gray-400 text-gray-700 hover:bg-gray-50'
          }`}
        >
          Test Scan
        </button>
      </div>
    </div>
  );
}
