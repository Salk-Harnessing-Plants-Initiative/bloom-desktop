import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useContinuousMode } from '../../../src/renderer/hooks/useContinuousMode';
import type { ScannerPanelState } from '../../../src/types/graviscan';

function scanner(
  overrides: Partial<ScannerPanelState> = {}
): ScannerPanelState {
  return {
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
    ...overrides,
  };
}

describe('useContinuousMode', () => {
  const ENTER_BOTH =
    'Enter an interval and a duration (in minutes) to start a continuous scan.';
  const MORE_THAN_ZERO = 'Interval and duration must be more than 0 minutes.';

  function render() {
    return renderHook(() =>
      useContinuousMode({
        scannerStates: [scanner()],
        dpi: 1200,
        regionMm: { width: 140, height: 140 },
      })
    );
  }

  it('opens in continuous mode with the interval and duration empty', () => {
    const { result } = render();
    expect(result.current.isContinuous).toBe(true);
    expect(result.current.intervalMinutes).toBeNull();
    expect(result.current.durationMinutes).toBeNull();
    expect(result.current.validate()).toBe(ENTER_BOTH);
  });

  it('asks for both values until both are filled in', () => {
    const { result } = render();
    act(() => result.current.setIntervalMinutes(5));
    expect(result.current.validate()).toBe(ENTER_BOTH);
    act(() => result.current.setDurationMinutes(60));
    expect(result.current.validate()).toBeNull();
    act(() => result.current.setIntervalMinutes(null));
    expect(result.current.validate()).toBe(ENTER_BOTH);
  });

  it('rejects a zero-or-negative interval or duration before it would ever reach startScan()', () => {
    const { result } = render();
    act(() => {
      result.current.setIntervalMinutes(5);
      result.current.setDurationMinutes(60);
    });

    act(() => result.current.setIntervalMinutes(0));
    expect(result.current.validate()).toBe(MORE_THAN_ZERO);
    act(() => result.current.setIntervalMinutes(-5));
    expect(result.current.validate()).toBe(MORE_THAN_ZERO);
    act(() => result.current.setIntervalMinutes(5));
    expect(result.current.validate()).toBeNull();

    // A duration of 0 would give a session of zero cycles.
    act(() => result.current.setDurationMinutes(0));
    expect(result.current.validate()).toBe(MORE_THAN_ZERO);
    act(() => result.current.setDurationMinutes(Number.NaN));
    expect(result.current.validate()).toBe(MORE_THAN_ZERO);
  });

  it('needs no interval or duration for a single scan', () => {
    const { result } = render();
    act(() => result.current.setIsContinuous(false));
    expect(result.current.validate()).toBeNull();
    act(() => result.current.setIntervalMinutes(0));
    expect(result.current.validate()).toBeNull();
  });

  it('assembles cadenceContext with platesPerScanner from real gridMode values, not a hardcoded constant', () => {
    const { result } = renderHook(() =>
      useContinuousMode({
        scannerStates: [
          scanner({ scannerId: 'sc-1', gridMode: '2grid' }),
          scanner({ scannerId: 'sc-2', gridMode: '4grid' }),
        ],
        dpi: 1200,
        regionMm: { width: 140, height: 140 },
      })
    );

    // 4grid has more positions than 2grid — platesPerScanner should be the
    // max across assigned scanners (worst case), derived from
    // createPlateAssignments(gridMode).length, not a hardcoded 4.
    expect(result.current.cadenceContext.platesPerScanner).toBe(4);
    expect(result.current.cadenceContext.scannerCount).toBe(2);
    expect(result.current.cadenceContext.dpi).toBe(1200);
    expect(result.current.cadenceContext.regionMm).toEqual({
      width: 140,
      height: 140,
    });
  });

  it('computes platesPerScanner as 2 when every assigned scanner is 2grid', () => {
    const { result } = renderHook(() =>
      useContinuousMode({
        scannerStates: [
          scanner({ scannerId: 'sc-1', gridMode: '2grid' }),
          scanner({ scannerId: 'sc-2', gridMode: '2grid' }),
        ],
        dpi: 1200,
        regionMm: { width: 140, height: 140 },
      })
    );
    expect(result.current.cadenceContext.platesPerScanner).toBe(2);
  });
});
