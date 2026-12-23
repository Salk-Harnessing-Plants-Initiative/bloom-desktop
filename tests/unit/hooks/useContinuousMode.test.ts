import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  useContinuousMode,
  ENTER_TIMING_MESSAGE,
  INTERVAL_RANGE_MESSAGE,
  DURATION_RANGE_MESSAGE,
  rememberTiming,
} from '../../../src/renderer/hooks/useContinuousMode';
import type { ScannerPanelState } from '../../../src/types/graviscan';

// The rig's own storage keys, so a rig station keeps its values.
const INTERVAL_KEY = 'graviscan:scanInterval';
const DURATION_KEY = 'graviscan:scanDuration';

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
  beforeEach(() => {
    localStorage.clear();
  });

  function render() {
    return renderHook(() =>
      useContinuousMode({
        scannerStates: [scanner()],
        dpi: 1200,
        regionMm: { width: 140, height: 140 },
      })
    );
  }

  describe('defaults and remembered values, as on the rig', () => {
    it('opens in continuous mode with 5 and 60 minutes when nothing is stored', () => {
      const { result } = render();
      expect(result.current.isContinuous).toBe(true);
      expect(result.current.intervalMinutes).toBe(5);
      expect(result.current.durationMinutes).toBe(60);
      expect(result.current.validate()).toBeNull();
    });

    it('opens with the last values stored on this machine', () => {
      localStorage.setItem(INTERVAL_KEY, '10');
      localStorage.setItem(DURATION_KEY, '120');
      const { result } = render();
      expect(result.current.intervalMinutes).toBe(10);
      expect(result.current.durationMinutes).toBe(120);
    });

    it.each(['1', '121', '2.5', '"abc"', 'not json'])(
      'ignores a stored interval of %s',
      (stored) => {
        localStorage.setItem(INTERVAL_KEY, stored);
        expect(render().result.current.intervalMinutes).toBe(5);
      }
    );

    it.each(['0', '1441', 'null'])(
      'ignores a stored duration of %s',
      (stored) => {
        localStorage.setItem(DURATION_KEY, stored);
        expect(render().result.current.durationMinutes).toBe(60);
      }
    );

    it('remembers nothing while the operator types', () => {
      const { result } = render();
      act(() => result.current.setIntervalMinutes(12));
      act(() => result.current.setDurationMinutes(144));
      expect(localStorage.getItem(INTERVAL_KEY)).toBeNull();
      expect(localStorage.getItem(DURATION_KEY)).toBeNull();
    });

    it('rememberTiming saves both values when they are valid', () => {
      rememberTiming(10, 90);
      expect(localStorage.getItem(INTERVAL_KEY)).toBe('10');
      expect(localStorage.getItem(DURATION_KEY)).toBe('90');
      expect(render().result.current.intervalMinutes).toBe(10);
    });

    it('rememberTiming saves no invalid or empty value', () => {
      rememberTiming(10, 90);
      rememberTiming(2, null);
      expect(localStorage.getItem(INTERVAL_KEY)).toBe('10');
      expect(localStorage.getItem(DURATION_KEY)).toBe('90');
    });

    it('does not remember the mode', () => {
      const first = render();
      act(() => first.result.current.setIsContinuous(false));
      first.unmount();
      expect(render().result.current.isContinuous).toBe(true);
    });
  });

  describe('limits', () => {
    it.each([2, 121, 2.5, 0, -5, Number.NaN])(
      'refuses an interval of %s',
      (value) => {
        const { result } = render();
        act(() => result.current.setIntervalMinutes(value));
        expect(result.current.validate()).toBe(INTERVAL_RANGE_MESSAGE);
      }
    );

    it.each([0, 1441, 2.5, Number.NaN])('refuses a duration of %s', (value) => {
      const { result } = render();
      act(() => result.current.setDurationMinutes(value));
      expect(result.current.validate()).toBe(DURATION_RANGE_MESSAGE);
    });

    it.each([
      [3, 1],
      [120, 1440],
    ])('accepts %s and %s minutes', (interval, duration) => {
      const { result } = render();
      act(() => {
        result.current.setIntervalMinutes(interval);
        result.current.setDurationMinutes(duration);
      });
      expect(result.current.validate()).toBeNull();
    });

    it('asks for a value, and how to scan once, while a field is empty', () => {
      const { result } = render();
      act(() => result.current.setDurationMinutes(null));
      expect(result.current.validate()).toBe(ENTER_TIMING_MESSAGE);
      expect(ENTER_TIMING_MESSAGE).toBe(
        'Enter an interval and a duration (in minutes) to start a continuous scan, or untick Continuous scan to scan once.'
      );
      expect(INTERVAL_RANGE_MESSAGE).toBe(
        'Interval must be a whole number of minutes from 3 to 120.'
      );
      expect(DURATION_RANGE_MESSAGE).toBe(
        'Duration must be a whole number of minutes from 1 to 1,440 (24 hours).'
      );
    });

    it('needs no interval or duration for a single scan', () => {
      const { result } = render();
      act(() => result.current.setIsContinuous(false));
      act(() => result.current.setIntervalMinutes(null));
      expect(result.current.validate()).toBeNull();
      act(() => result.current.setIntervalMinutes(0));
      expect(result.current.validate()).toBeNull();
    });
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
