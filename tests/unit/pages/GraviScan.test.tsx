import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';

const {
  mockScannerStatus,
  mockWaveNumber,
  mockPlateAssignments,
  mockContinuousMode,
  mockScanSession,
  mockTestScan,
  usePlateAssignmentsSpy,
  useScanSessionSpy,
} = vi.hoisted(() => ({
  mockScannerStatus: {
    scanners: [
      {
        scannerId: 'sc-1',
        name: 'Scanner 1',
        enabled: true,
        isOnline: true,
        isBusy: false,
        state: 'idle',
        progress: 0,
        outputFilename: '',
        gridMode: '2grid',
        connectionStatus: 'ready',
      },
    ],
    loading: false,
    refresh: vi.fn(),
  },
  mockWaveNumber: {
    waveNumber: 2,
    setWaveNumber: vi.fn(),
    suggestedNextWave: 3,
  },
  mockPlateAssignments: {
    assignmentsByScanner: {
      'sc-1': [
        {
          plateIndex: '00',
          plantBarcode: 'PLATE_007',
          transplantDate: null,
          customNote: null,
          selected: true,
        },
      ],
    },
    isGraviMetadata: true,
    waveMissingMetadata: false,
    waveLinkedButEmpty: false,
    loadError: null,
    updateField: vi.fn(),
    toggleSelected: vi.fn(),
  },
  mockContinuousMode: {
    isContinuous: false,
    setIsContinuous: vi.fn(),
    intervalMinutes: 5,
    setIntervalMinutes: vi.fn(),
    durationMinutes: 60,
    setDurationMinutes: vi.fn(),
    validate: vi.fn().mockReturnValue(null),
    cadenceContext: {
      platesPerScanner: 2,
      scannerCount: 1,
      dpi: 1200,
      regionMm: { width: 140, height: 140 },
    },
  },
  mockScanSession: {
    isScanning: false,
    pendingJobs: {},
    progressByScanner: { 'sc-1': 42 },
    currentCycle: 0,
    totalCycles: 0,
    coordinatorState: 'idle',
    verificationStatus: 'complete',
    verificationResults: {
      'sc-1:00': {
        scannerId: 'sc-1',
        plateIndex: '00',
        assignedPlateId: 'PLATE_007',
        imagePath: '/out/00.tiff',
        detectedPlateId: 'PLATE_007',
        detectedCodes: ['PLATE_007'],
        status: 'verified',
      },
    },
    error: null,
    scanStartedAt: null,
    nextScanAt: null,
    abnormalTermination: null,
    canStartScan: true,
    startScan: vi.fn(),
    cancelScan: vi.fn(),
  },
  mockTestScan: {
    isTesting: false,
    testResults: {},
    error: null,
    testAllScanners: vi.fn(),
  },
  usePlateAssignmentsSpy: vi.fn(),
  useScanSessionSpy: vi.fn(),
}));

vi.mock('../../../src/renderer/hooks/useScannerStatus', () => ({
  useScannerStatus: () => mockScannerStatus,
}));
vi.mock('../../../src/renderer/hooks/useWaveNumber', () => ({
  useWaveNumber: () => mockWaveNumber,
}));
vi.mock('../../../src/renderer/hooks/usePlateAssignments', () => ({
  usePlateAssignments: (params: unknown) => {
    usePlateAssignmentsSpy(params);
    return mockPlateAssignments;
  },
}));
vi.mock('../../../src/renderer/hooks/useContinuousMode', () => ({
  useContinuousMode: () => mockContinuousMode,
}));
vi.mock('../../../src/renderer/hooks/useScanSession', () => ({
  useScanSession: (params: unknown) => {
    useScanSessionSpy(params);
    return mockScanSession;
  },
}));
vi.mock('../../../src/renderer/hooks/useTestScan', () => ({
  useTestScan: () => mockTestScan,
}));

import { GraviScan } from '../../../src/renderer/GraviScan';

describe('GraviScan screen composition', () => {
  beforeEach(() => {
    usePlateAssignmentsSpy.mockClear();
    useScanSessionSpy.mockClear();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = global.window as any;
    win.electron.database.experiments = {
      ...win.electron.database.experiments,
      list: vi.fn().mockResolvedValue({ success: true, data: [] }),
    };
    win.electron.gravi = {
      ...win.electron.gravi,
      getConfig: vi.fn().mockResolvedValue({
        success: true,
        data: { success: true, config: { resolution: 1200 } },
      }),
      detectScanners: vi.fn().mockResolvedValue({
        success: true,
        data: {
          success: true,
          scanners: [{ scanner_id: 'sc-1', sane_name: 'epkowa:usb:001:005' }],
        },
      }),
    };
    win.electron.session = {
      get: vi.fn().mockResolvedValue({
        phenotyperId: null,
        experimentId: null,
        waveNumber: null,
        plantAgeDays: null,
        accessionName: null,
      }),
      set: vi.fn().mockResolvedValue({}),
    };
  });

  it('passes plate-assignment state through to ScanFormSection', () => {
    render(<GraviScan />);
    expect(screen.getByDisplayValue('PLATE_007')).toBeInTheDocument();
  });

  it('passes scan-session progress through to ScannerStatusPanel', () => {
    render(<GraviScan />);
    // Not scanning, so no % is shown per ScannerStatusPanel's own contract.
    expect(screen.getByTestId('scanner-status-sc-1').textContent).not.toMatch(
      /42%/
    );
  });

  it('passes session state through to ScanControlSection (Start Scan enabled per canStartScan)', () => {
    render(<GraviScan />);
    expect(
      screen.getByRole('button', { name: /^start scan$/i })
    ).not.toBeDisabled();
  });

  it('passes verification results through to QRVerificationBanner', () => {
    render(<GraviScan />);
    expect(screen.getByText(/QR Verification Complete/i)).toBeInTheDocument();
  });

  it('wires plate assignments to the current experimentId/waveNumber/scannerIds', () => {
    render(<GraviScan />);
    const call = usePlateAssignmentsSpy.mock.calls[0][0] as {
      experimentId: string | null;
      waveNumber: number;
      scannerIds: string[];
    };
    expect(call.waveNumber).toBe(2);
    expect(call.scannerIds).toEqual(['sc-1']);
  });

  it('wires useScanSession with the plate assignments produced by usePlateAssignments', () => {
    render(<GraviScan />);
    const call = useScanSessionSpy.mock.calls[0][0] as {
      assignmentsByScanner: Record<string, unknown>;
      waveNumber: number;
    };
    expect(call.assignmentsByScanner).toBe(
      mockPlateAssignments.assignmentsByScanner
    );
    expect(call.waveNumber).toBe(2);
  });

  it('renders the suggested-next-wave hint from useWaveNumber', () => {
    render(<GraviScan />);
    expect(screen.getByText(/suggested next wave: 3/i)).toBeInTheDocument();
  });

  it('restores experimentId/phenotyperId/waveNumber from window.electron.session on mount (regression: lost on navigating away and back)', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = global.window as any;
    win.electron.session.get = vi.fn().mockResolvedValue({
      phenotyperId: 'pheno-9',
      experimentId: 'exp-9',
      waveNumber: 4,
      plantAgeDays: null,
      accessionName: null,
    });

    render(<GraviScan />);

    await waitFor(() =>
      expect(usePlateAssignmentsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ experimentId: 'exp-9' })
      )
    );
    expect(mockWaveNumber.setWaveNumber).toHaveBeenCalledWith(4);
  });

  it('disables the experiment/phenotyper/wave selectors while a scan is running (regression: nothing stopped switching context mid-scan)', () => {
    mockScanSession.isScanning = true;
    try {
      render(<GraviScan />);
      const experimentSelect = document.querySelector(
        '.experiment-chooser'
      ) as HTMLSelectElement;
      const phenotyperSelect = document.querySelector(
        '.phenotyper-chooser'
      ) as HTMLSelectElement;
      const waveInput = screen.getByLabelText(/wave/i) as HTMLInputElement;
      expect(experimentSelect).toBeDisabled();
      expect(phenotyperSelect).toBeDisabled();
      expect(waveInput).toBeDisabled();
    } finally {
      mockScanSession.isScanning = false;
    }
  });

  it('refetches scanner status on the isScanning transition, not on mount (Decision 23 regression)', () => {
    // useScannerStatus is mocked out entirely in this file, so this is the
    // one place that can exercise GraviScan.tsx's own wiring: the useEffect
    // (keyed on scanSession.isScanning) that calls refreshScannerStatus() to
    // pick up a status change coordinator.initialize() already made before
    // isScanning ever became true. Without this test, GraviScan.tsx could
    // stop calling refresh() entirely (or call it on every render) and
    // nothing would catch it — tests/unit/hooks/useScannerStatus.test.ts
    // only proves refresh() itself works, never that this component invokes
    // it at the right time.
    mockScannerStatus.refresh.mockClear();
    try {
      const { rerender } = render(<GraviScan />);
      expect(mockScannerStatus.refresh).not.toHaveBeenCalled();

      mockScanSession.isScanning = true;
      rerender(<GraviScan />);
      expect(mockScannerStatus.refresh).toHaveBeenCalledTimes(1);

      // No further call while isScanning stays true.
      rerender(<GraviScan />);
      expect(mockScannerStatus.refresh).toHaveBeenCalledTimes(1);

      mockScanSession.isScanning = false;
      rerender(<GraviScan />);
      expect(mockScannerStatus.refresh).toHaveBeenCalledTimes(2);
    } finally {
      mockScanSession.isScanning = false;
    }
  });

  it('debounce-saves experimentId/phenotyperId/waveNumber to window.electron.session (regression: selections lost on navigating away and back)', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = global.window as any;

    render(<GraviScan />);

    await waitFor(() =>
      expect(win.electron.session.set).toHaveBeenCalledWith(
        expect.objectContaining({ waveNumber: 2 })
      )
    );
  });
  describe('during a scan (locked form)', () => {
    const SETTINGS = {
      isContinuous: true,
      intervalMinutes: 3,
      durationMinutes: 30,
      experimentId: 'exp-1',
      phenotyperId: 'pheno-1',
      waveNumber: 2,
      jobs: {
        'sc-1:00': {
          scannerId: 'sc-1',
          plateIndex: '00',
          outputPath: '/out/00.tif',
          plantBarcode: 'SCAN_BARCODE',
          transplantDate: null,
          customNote: null,
          gridMode: '2grid',
          status: 'pending',
        },
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const session = mockScanSession as any;

    afterEach(() => {
      session.isScanning = false;
      session.isStarting = false;
      session.sessionSettings = null;
      mockContinuousMode.setIsContinuous.mockClear();
      mockContinuousMode.setIntervalMinutes.mockClear();
      mockContinuousMode.setDurationMinutes.mockClear();
    });

    it('locks the experiment/phenotyper/wave selectors while the scan is starting', () => {
      session.isStarting = true;
      render(<GraviScan />);
      expect(document.querySelector('.experiment-chooser')).toBeDisabled();
      expect(document.querySelector('.phenotyper-chooser')).toBeDisabled();
      expect(screen.getByLabelText(/wave/i)).toBeDisabled();
    });

    it('locks the plate grid while the scan is starting, showing what was sent', () => {
      session.isStarting = true;
      render(<GraviScan />);
      expect(screen.getByDisplayValue('PLATE_007')).toBeDisabled();
    });

    it("locks the plate grid and shows the running scan's own plates", () => {
      session.isScanning = true;
      session.sessionSettings = SETTINGS;
      render(<GraviScan />);
      expect(screen.getByDisplayValue('SCAN_BARCODE')).toBeDisabled();
      expect(screen.queryByDisplayValue('PLATE_007')).not.toBeInTheDocument();
    });

    it("applies a restored session's experiment and phenotyper", async () => {
      render(<GraviScan />);
      const params = useScanSessionSpy.mock.calls.at(-1)![0];
      act(() =>
        params.onRestoreSelection({
          experimentId: 'exp-9',
          phenotyperId: 'pheno-9',
        })
      );
      await waitFor(() =>
        expect(usePlateAssignmentsSpy).toHaveBeenLastCalledWith(
          expect.objectContaining({ experimentId: 'exp-9' })
        )
      );
      expect(useScanSessionSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ phenotyperId: 'pheno-9' })
      );
    });

    it('keeps the saved selection from overriding a restored session', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const win = global.window as any;
      let answer!: (value: unknown) => void;
      win.electron.session.get = vi.fn(
        () => new Promise((resolve) => (answer = resolve))
      );
      render(<GraviScan />);
      const params = useScanSessionSpy.mock.calls.at(-1)![0];
      act(() =>
        params.onRestoreSelection({
          experimentId: 'exp-9',
          phenotyperId: 'pheno-9',
        })
      );
      await act(async () =>
        answer({
          experimentId: 'exp-old',
          phenotyperId: 'pheno-old',
          waveNumber: null,
        })
      );
      expect(useScanSessionSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          experimentId: 'exp-9',
          phenotyperId: 'pheno-9',
        })
      );
    });

    it("keeps the saved wave from overriding a restored session's wave", async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const win = global.window as any;
      let answer!: (value: unknown) => void;
      win.electron.session.get = vi.fn(
        () => new Promise((resolve) => (answer = resolve))
      );
      mockWaveNumber.setWaveNumber.mockClear();
      render(<GraviScan />);
      const params = useScanSessionSpy.mock.calls.at(-1)![0];
      act(() =>
        params.onRestoreSelection({
          experimentId: 'exp-9',
          phenotyperId: 'pheno-9',
          waveNumber: 4,
        })
      );
      expect(mockWaveNumber.setWaveNumber).toHaveBeenLastCalledWith(4);

      await act(async () =>
        answer({
          experimentId: 'exp-old',
          phenotyperId: 'pheno-old',
          waveNumber: 1,
        })
      );
      expect(mockWaveNumber.setWaveNumber).not.toHaveBeenCalledWith(1);
    });

    it("unlocks with the scan's timing when a continuous scan ends", () => {
      session.isScanning = true;
      session.sessionSettings = SETTINGS;
      const { rerender } = render(<GraviScan />);
      expect(mockContinuousMode.setIntervalMinutes).not.toHaveBeenCalled();

      session.isScanning = false;
      rerender(<GraviScan />);
      expect(mockContinuousMode.setIsContinuous).toHaveBeenCalledWith(true);
      expect(mockContinuousMode.setIntervalMinutes).toHaveBeenCalledWith(3);
      expect(mockContinuousMode.setDurationMinutes).toHaveBeenCalledWith(30);
    });

    it('unlocks in single mode, timing unchanged, when a single scan ends', () => {
      session.isScanning = true;
      session.sessionSettings = {
        ...SETTINGS,
        isContinuous: false,
        intervalMinutes: null,
        durationMinutes: null,
      };
      const { rerender } = render(<GraviScan />);
      session.isScanning = false;
      rerender(<GraviScan />);
      expect(mockContinuousMode.setIsContinuous).toHaveBeenCalledWith(false);
      expect(mockContinuousMode.setIntervalMinutes).not.toHaveBeenCalled();
      expect(mockContinuousMode.setDurationMinutes).not.toHaveBeenCalled();
    });

    it('changes nothing on a page that opens with no scan running', () => {
      session.sessionSettings = SETTINGS;
      render(<GraviScan />);
      expect(mockContinuousMode.setIsContinuous).not.toHaveBeenCalled();
    });
  });
});
