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

let activityListeners: Array<() => void>;
const getScanActivity = vi.fn();

function status(busy: boolean) {
  return { success: true, data: { busy } };
}

/** The main process announces a change of scan activity. */
async function announce(busy: boolean) {
  getScanActivity.mockResolvedValue(status(busy));
  await act(async () => activityListeners.forEach((cb) => cb()));
}

beforeEach(() => {
  vi.clearAllMocks();
  activityListeners = [];
  getScanActivity.mockResolvedValue(status(false));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const win = global.window as any;
  win.electron = {
    ...win.electron,
    scanner: { getScannerId: vi.fn().mockResolvedValue('TestScanner') },
    gravi: {
      getScanActivity,
      onScanActivityChanged: vi.fn((cb: () => void) => {
        activityListeners.push(cb);
        return () => {};
      }),
      onIntervalComplete: vi.fn(() => () => {}),
      onCancelled: vi.fn(() => () => {}),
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
    getScanActivity.mockResolvedValue(status(true));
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
    getScanActivity.mockResolvedValue(status(true));
    renderLayout('graviscan');
    await waitFor(() =>
      expect(link(/^metadata$/i)).toHaveAttribute('aria-disabled', 'true')
    );

    expect(link(/browse graviscans/i)).not.toHaveAttribute('aria-disabled');
    fireEvent.click(link(/browse graviscans/i));
    expect(screen.getByText('Browse content')).toBeInTheDocument();
  });

  it('makes them available again once the scan has ended', async () => {
    getScanActivity.mockResolvedValue(status(true));
    renderLayout('graviscan');
    await waitFor(() =>
      expect(link(/^experiments$/i)).toHaveAttribute('aria-disabled', 'true')
    );

    await announce(false);

    await waitFor(() =>
      expect(link(/^experiments$/i)).not.toHaveAttribute('aria-disabled')
    );
    expect(link(/^experiments$/i)).not.toHaveAttribute('title');
    fireEvent.click(link(/^experiments$/i));
    expect(screen.getByText('Experiments content')).toBeInTheDocument();
  });

  it('locks them from the Start click, while the scanners are still starting', async () => {
    renderLayout('graviscan');
    await waitFor(() => expect(getScanActivity).toHaveBeenCalled());
    expect(link(/^metadata$/i)).not.toHaveAttribute('aria-disabled');

    // Start accepted: the main process is busy before any session exists.
    await announce(true);

    await waitFor(() =>
      expect(link(/^metadata$/i)).toHaveAttribute('aria-disabled', 'true')
    );
  });

  it('unlocks them after a Test Scan, which ends with no QR check (#584)', async () => {
    renderLayout('graviscan');
    await waitFor(() => expect(getScanActivity).toHaveBeenCalled());
    await announce(true);
    await waitFor(() =>
      expect(link(/^metadata$/i)).toHaveAttribute('aria-disabled', 'true')
    );

    // The Test Scan's session is cleared; no verify event follows.
    await announce(false);

    await waitFor(() =>
      expect(link(/^metadata$/i)).not.toHaveAttribute('aria-disabled')
    );
    fireEvent.click(link(/^metadata$/i));
    expect(screen.getByText('Metadata content')).toBeInTheDocument();
  });

  it('leaves CylinderScan alone: Experiments opens, and no GraviScan scan activity is asked for', async () => {
    renderLayout('cylinderscan');

    fireEvent.click(link(/^experiments$/i));
    expect(screen.getByText('Experiments content')).toBeInTheDocument();
    expect(getScanActivity).not.toHaveBeenCalled();
  });
});
