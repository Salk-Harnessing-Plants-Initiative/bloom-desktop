/**
 * The Capture Scan timing form with the real continuous-mode state:
 * continuous by default, with the rig's defaults (5 and 60 minutes, or the
 * last values used on this machine) and its limits (interval 3–120,
 * duration 1–1,440, whole minutes).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { ScanControlSection } from '../../../src/renderer/components/graviscan/ScanControlSection';
import type { UseScanSessionResult } from '../../../src/renderer/hooks/useScanSession';
import type { UseTestScanResult } from '../../../src/renderer/hooks/useTestScan';
import {
  useContinuousMode,
  ENTER_TIMING_MESSAGE,
  INTERVAL_RANGE_MESSAGE,
} from '../../../src/renderer/hooks/useContinuousMode';
import type { ScannerPanelState } from '../../../src/types/graviscan';

function scanSession(
  overrides: Partial<UseScanSessionResult> = {}
): UseScanSessionResult {
  return {
    isScanning: false,
    isStarting: false,
    pendingJobs: {},
    progressByScanner: {},
    currentCycle: 0,
    totalCycles: 0,
    coordinatorState: 'idle',
    verificationStatus: 'idle',
    verificationResults: {},
    error: null,
    scanStartedAt: null,
    nextScanAt: null,
    abnormalTermination: null,
    canStartScan: true,
    sessionSettings: null,
    startScan: vi.fn().mockResolvedValue(undefined),
    cancelScan: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as UseScanSessionResult;
}

function testScan(): UseTestScanResult {
  return {
    isTesting: false,
    testResults: {},
    error: null,
    testAllScanners: vi.fn().mockResolvedValue(undefined),
  };
}

const scanners: ScannerPanelState[] = Array.from({ length: 5 }, (_, i) => ({
  scannerId: `sc-${i}`,
  name: `Scanner ${i}`,
  enabled: true,
  isOnline: true,
  isBusy: false,
  state: 'idle',
  progress: 0,
  outputFilename: '',
  gridMode: '4grid',
  connectionStatus: 'ready',
}));

function Form({ session = scanSession() }: { session?: UseScanSessionResult }) {
  const mode = useContinuousMode({
    scannerStates: scanners,
    dpi: 1200,
    regionMm: { width: 140, height: 140 },
  });
  return (
    <ScanControlSection
      scanSession={session}
      continuousMode={mode}
      testScan={testScan()}
      waveMissingMetadata={false}
      anyPlateFilled
      startBlockedReason={null}
    />
  );
}

const start = () => screen.getByRole('button', { name: 'Start Scan' });
const interval = () => screen.getByLabelText(/interval/i);
const duration = () => screen.getByLabelText(/duration/i);

describe('ScanControlSection timing, with the real continuous-mode state', () => {
  beforeEach(() => {
    localStorage.clear();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = global.window as any;
    win.electron.gravi = {
      ...win.electron.gravi,
      onOvertime: vi.fn(() => () => {}),
    };
  });

  it("opens in continuous mode with the rig's 5 and 60 minutes, ready to start", () => {
    render(<Form />);
    expect(
      screen.getByRole('checkbox', { name: /continuous scan/i })
    ).toBeChecked();
    expect(interval()).toHaveValue(5);
    expect(duration()).toHaveValue(60);
    expect(start()).toBeEnabled();
    expect(screen.queryByTestId('timing-message')).not.toBeInTheDocument();
  });

  it('opens with the last values used on this machine', () => {
    localStorage.setItem('graviscan:scanInterval', '10');
    localStorage.setItem('graviscan:scanDuration', '120');
    render(<Form />);
    expect(interval()).toHaveValue(10);
    expect(duration()).toHaveValue(120);
  });

  it('keeps an interval under 3 minutes as typed, and refuses it as an error', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.clear(interval());
    await user.type(interval(), '2');

    expect(interval()).toHaveValue(2);
    expect(start()).toBeDisabled();
    const message = screen.getByTestId('timing-message');
    expect(message).toHaveTextContent(INTERVAL_RANGE_MESSAGE);
    expect(message).toHaveClass('bg-red-50');
  });

  it('asks for a cleared value as a notice, not an error', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.clear(duration());

    expect(start()).toBeDisabled();
    const message = screen.getByTestId('timing-message');
    expect(message).toHaveTextContent(ENTER_TIMING_MESSAGE);
    expect(message).toHaveClass('bg-amber-50');
    expect(message).not.toHaveClass('bg-red-50');

    await user.type(duration(), '90');
    expect(start()).toBeEnabled();
  });

  it('sets the inputs to the limits, in whole minutes', () => {
    render(<Form />);
    expect(interval()).toHaveAttribute('min', '3');
    expect(interval()).toHaveAttribute('max', '120');
    expect(interval()).toHaveAttribute('step', '1');
    expect(duration()).toHaveAttribute('min', '1');
    expect(duration()).toHaveAttribute('max', '1440');
    expect(duration()).toHaveAttribute('step', '1');
  });

  it('needs no timing for a single scan', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.clear(interval());
    await user.click(
      screen.getByRole('checkbox', { name: /continuous scan/i })
    );
    expect(screen.queryByLabelText(/interval/i)).not.toBeInTheDocument();
    expect(start()).toBeEnabled();
  });

  it('shows no cadence warning while a value is missing or out of range', async () => {
    const user = userEvent.setup();
    render(<Form />);
    // 20 plates at 1200 dpi take longer than 3 minutes.
    await user.clear(interval());
    await user.type(interval(), '3');
    expect(screen.getByTestId('cadence-warning-banner')).toBeInTheDocument();

    await user.clear(interval());
    expect(
      screen.queryByTestId('cadence-warning-banner')
    ).not.toBeInTheDocument();
    await user.type(interval(), '2');
    expect(
      screen.queryByTestId('cadence-warning-banner')
    ).not.toBeInTheDocument();
  });
  describe('during a scan', () => {
    const LOCKED = 'Locked while a scan is in progress';
    const checkbox = () =>
      screen.getByRole('checkbox', { name: /continuous scan/i });

    function settings(overrides: Record<string, unknown> = {}) {
      return {
        isContinuous: true,
        intervalMinutes: 3,
        durationMinutes: 30,
        experimentId: 'exp-1',
        phenotyperId: 'pheno-1',
        waveNumber: 1,
        jobs: {},
        ...overrides,
      };
    }

    it('locks the mode and timing while the scan is starting', () => {
      render(<Form session={scanSession({ isStarting: true })} />);
      for (const field of [checkbox(), interval(), duration()]) {
        expect(field).toBeDisabled();
        expect(field).toHaveAttribute('title', LOCKED);
      }
      // Still the page's own values: they are what is being sent.
      expect(interval()).toHaveValue(5);
    });

    it("shows a running continuous scan's own timing, locked", () => {
      render(
        <Form
          session={scanSession({
            isScanning: true,
            sessionSettings: settings(),
          })}
        />
      );
      expect(checkbox()).toBeChecked();
      expect(checkbox()).toBeDisabled();
      expect(interval()).toHaveValue(3);
      expect(duration()).toHaveValue(30);
      expect(interval()).toBeDisabled();
      expect(duration()).toBeDisabled();
    });

    it('shows a running single scan as single, with no timing fields', () => {
      render(
        <Form
          session={scanSession({
            isScanning: true,
            sessionSettings: settings({
              isContinuous: false,
              intervalMinutes: null,
              durationMinutes: null,
            }),
          })}
        />
      );
      expect(checkbox()).not.toBeChecked();
      expect(checkbox()).toBeDisabled();
      expect(screen.queryByLabelText(/interval/i)).not.toBeInTheDocument();
      expect(screen.queryByTestId('timing-message')).not.toBeInTheDocument();
    });

    it('shows no timing message, even if the page form was left incomplete', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<Form />);
      await user.clear(duration());
      expect(screen.getByTestId('timing-message')).toBeInTheDocument();

      rerender(
        <Form
          session={scanSession({
            isScanning: true,
            sessionSettings: settings(),
          })}
        />
      );
      expect(screen.queryByTestId('timing-message')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('cadence-warning-banner')
      ).not.toBeInTheDocument();
    });
  });
});
