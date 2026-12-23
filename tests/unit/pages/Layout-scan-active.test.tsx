/**
 * Unit tests for Layout — Metadata and Experiments can't be opened from the
 * sidebar while a GraviScan scan is running (they change a wave's plate
 * assignments, which the running scan has already recorded).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  waitFor,
  act,
  fireEvent,
} from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { Layout } from '../../../src/renderer/Layout';
import { UploadStatusProvider } from '../../../src/renderer/contexts/UploadStatusContext';
import { UnsavedChangesProvider } from '../../../src/renderer/contexts/UnsavedChangesContext';

const UNAVAILABLE = 'Not available while a scan is in progress';

let scanStartedListeners: Array<() => void>;
let cancelledListeners: Array<() => void>;
const getScanStatus = vi.fn();

function status(isActive: boolean) {
  return { success: true, data: isActive ? { isActive: true } : null };
}

beforeEach(() => {
  vi.clearAllMocks();
  scanStartedListeners = [];
  cancelledListeners = [];
  getScanStatus.mockResolvedValue(status(false));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const win = global.window as any;
  win.electron = {
    ...win.electron,
    scanner: { getScannerId: vi.fn().mockResolvedValue('TestScanner') },
    gravi: {
      getScanStatus,
      onScanStarted: vi.fn((cb: () => void) => {
        scanStartedListeners.push(cb);
        return () => {};
      }),
      onCancelled: vi.fn((cb: () => void) => {
        cancelledListeners.push(cb);
        return () => {};
      }),
      onIntervalStart: vi.fn(() => () => {}),
      onIntervalComplete: vi.fn(() => () => {}),
      onVerifyComplete: vi.fn(() => () => {}),
      onScanError: vi.fn(() => () => {}),
      onWedgeDetected: vi.fn(() => () => {}),
      retryScanner: vi.fn().mockResolvedValue({ success: true }),
      onUploadProgress: vi.fn(() => () => {}),
    },
  };
});

function renderLayout(mode: string) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <UploadStatusProvider>
        <UnsavedChangesProvider>
          <Routes>
            <Route path="/" element={<Layout mode={mode} />}>
              <Route index element={<div>Home content</div>} />
              <Route path="metadata" element={<div>Metadata content</div>} />
              <Route
                path="experiments"
                element={<div>Experiments content</div>}
              />
              <Route
                path="browse-graviscans"
                element={<div>Browse content</div>}
              />
              <Route path="*" element={<div>Other content</div>} />
            </Route>
          </Routes>
        </UnsavedChangesProvider>
      </UploadStatusProvider>
    </MemoryRouter>
  );
}

const link = (name: RegExp) => screen.getByRole('link', { name });

describe('Layout during a GraviScan scan', () => {
  it('keeps Experiments and Metadata from opening, and says why', async () => {
    getScanStatus.mockResolvedValue(status(true));
    renderLayout('graviscan');

    await waitFor(() =>
      expect(link(/^experiments$/i)).toHaveAttribute('aria-disabled', 'true')
    );
    for (const name of [/^experiments$/i, /^metadata$/i]) {
      expect(link(name)).toHaveAttribute('title', UNAVAILABLE);
      fireEvent.click(link(name));
      expect(screen.getByText('Home content')).toBeInTheDocument();
    }
  });

  it('still lets the operator open Browse GraviScans', async () => {
    getScanStatus.mockResolvedValue(status(true));
    renderLayout('graviscan');
    await waitFor(() =>
      expect(link(/^metadata$/i)).toHaveAttribute('aria-disabled', 'true')
    );

    expect(link(/browse graviscans/i)).not.toHaveAttribute('aria-disabled');
    fireEvent.click(link(/browse graviscans/i));
    expect(screen.getByText('Browse content')).toBeInTheDocument();
  });

  it('makes them available again once the scan has ended', async () => {
    getScanStatus.mockResolvedValue(status(true));
    renderLayout('graviscan');
    await waitFor(() =>
      expect(link(/^experiments$/i)).toHaveAttribute('aria-disabled', 'true')
    );

    getScanStatus.mockResolvedValue(status(false));
    await act(async () => cancelledListeners.forEach((cb) => cb()));

    await waitFor(() =>
      expect(link(/^experiments$/i)).not.toHaveAttribute('aria-disabled')
    );
    expect(link(/^experiments$/i)).not.toHaveAttribute('title');
    fireEvent.click(link(/^experiments$/i));
    expect(screen.getByText('Experiments content')).toBeInTheDocument();
  });

  it('locks them when a scan starts while the app is open', async () => {
    renderLayout('graviscan');
    await waitFor(() => expect(getScanStatus).toHaveBeenCalled());
    expect(link(/^metadata$/i)).not.toHaveAttribute('aria-disabled');

    getScanStatus.mockResolvedValue(status(true));
    await act(async () => scanStartedListeners.forEach((cb) => cb()));

    await waitFor(() =>
      expect(link(/^metadata$/i)).toHaveAttribute('aria-disabled', 'true')
    );
  });

  it('leaves CylinderScan alone: Experiments opens, and no GraviScan status is asked for', async () => {
    renderLayout('cylinderscan');

    fireEvent.click(link(/^experiments$/i));
    expect(screen.getByText('Experiments content')).toBeInTheDocument();
    expect(getScanStatus).not.toHaveBeenCalled();
  });
});
