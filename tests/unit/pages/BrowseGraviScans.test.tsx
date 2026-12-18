/**
 * Tests for GraviScan Browse Scans: the most recent waves, 10 per page.
 *
 * The page asks the main process for one page of waves and shows each as
 * "Wave N · Experiment · Scientist". Search and page buttons ask for a new
 * page; only the newest reply is shown.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { BrowseGraviScans } from '../../../src/renderer/BrowseGraviScans';
import { ToastProvider } from '../../../src/renderer/contexts/ToastContext';
import type { DownloadProgress, WaveRow } from '../../../src/types/graviscan';

const browseWaves = vi.fn();
const downloadImages = vi.fn();
const getScanStatus = vi.fn();
let emitProgress: (progress: DownloadProgress) => void = () => {};
const onDownloadProgress = vi.fn(
  (callback: (progress: DownloadProgress) => void) => {
    emitProgress = callback;
    return () => {};
  }
);

function wave(i: number, overrides: Partial<WaveRow> = {}): WaveRow {
  return {
    experimentId: `exp-${i}`,
    experimentName: `Exp ${i}`,
    scientistName: 'Dr Lee',
    waveNumber: i,
    lastScannedAt: new Date(2026, 11, 1 + i).toISOString(),
    needsReview: false,
    ...overrides,
  };
}

/** Stand-in for the main process: `total` waves, 10 per page. */
function wavesOf(total: number) {
  return async (params: { page?: number } = {}) => {
    const last = Math.max(0, Math.ceil(total / 10) - 1);
    const page = Math.min(params.page ?? 0, last);
    const count = Math.max(0, Math.min(10, total - page * 10));
    return {
      success: true,
      data: {
        waves: Array.from({ length: count }, (_, j) => wave(page * 10 + j)),
        total,
        page,
      },
    };
  };
}

function Location() {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname + loc.search}</div>;
}

function renderPage() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/browse-scans']}>
        <Routes>
          <Route path="/browse-scans" element={<BrowseGraviScans />} />
          <Route path="/browse-scans/:experimentId" element={<Location />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>
  );
}

const rowTexts = () =>
  screen
    .getAllByTestId('wave-row')
    .map((r) => r.querySelector('p')?.textContent);

beforeEach(() => {
  browseWaves.mockReset();
  browseWaves.mockImplementation(wavesOf(3));
  downloadImages.mockReset();
  downloadImages.mockResolvedValue({
    success: true,
    copied: 4,
    total: 4,
    errors: [],
    savedTo: '/media/op/LAB_USB/Exp 1',
  });
  vi.spyOn(window, 'alert').mockImplementation(() => {});
  getScanStatus.mockReset();
  getScanStatus.mockResolvedValue({ isActive: false });
  Object.defineProperty(window, 'electron', {
    value: {
      database: { graviscans: { browseWaves } },
      graviscan: {
        downloadImages,
        getScanStatus,
        onDownloadProgress,
        onUploadProgress: () => () => {},
        onBoxBackupProgress: () => () => {},
        uploadAllScans: vi.fn(),
      },
    },
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('BrowseGraviScans', () => {
  it('asks for the first page of waves when it opens', async () => {
    renderPage();
    await screen.findAllByTestId('wave-row');

    expect(browseWaves).toHaveBeenCalledTimes(1);
    expect(browseWaves).toHaveBeenCalledWith({ page: 0, filters: undefined });
  });

  it('shows each wave as "Wave N · Experiment · Scientist"', async () => {
    browseWaves.mockResolvedValue({
      success: true,
      data: {
        waves: [
          wave(10, { experimentName: 'MaxTrial2' }),
          wave(0, { experimentName: 'Rice', scientistName: null }),
        ],
        total: 2,
        page: 0,
      },
    });
    renderPage();
    await screen.findAllByTestId('wave-row');

    expect(rowTexts()).toEqual([
      'Wave 10 · MaxTrial2 · Dr Lee',
      'Wave 0 · Rice · —',
    ]);
  });

  it('marks only the waves of an experiment that needs review', async () => {
    browseWaves.mockResolvedValue({
      success: true,
      data: {
        waves: [
          wave(2, { experimentName: 'Flagged', needsReview: true }),
          wave(1, { experimentName: 'Clean' }),
        ],
        total: 2,
        page: 0,
      },
    });
    renderPage();
    const rows = await screen.findAllByTestId('wave-row');

    expect(within(rows[0]).getByText('Needs Review')).toBeInTheDocument();
    expect(within(rows[1]).queryByText('Needs Review')).toBeNull();
  });

  it('has no upload-status filter', async () => {
    renderPage();
    await screen.findAllByTestId('wave-row');

    expect(screen.queryByText('Upload status')).not.toBeInTheDocument();
  });

  it('opens the experiment page with the wave selected', async () => {
    renderPage();
    const [row] = await screen.findAllByTestId('wave-row');

    fireEvent.click(row.querySelector('button')!);

    expect(screen.getByTestId('location')).toHaveTextContent(
      '/browse-scans/exp-0?wave=0'
    );
  });

  it('downloads the wave of the row', async () => {
    renderPage();
    await screen.findAllByTestId('wave-row');

    fireEvent.click(screen.getAllByText('Download')[1]);

    await waitFor(() =>
      expect(downloadImages).toHaveBeenCalledWith({
        experimentId: 'exp-1',
        experimentName: 'Exp 1',
        waveNumber: 1,
      })
    );
    expect(
      await screen.findByText(
        'Wave 1 of Exp 1: downloaded 4 of 4 images. Saved to /media/op/LAB_USB/Exp 1. Eject the drive before unplugging it.'
      )
    ).toBeInTheDocument();
    // Messages are toasts, not pop-ups.
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('says why a download was refused', async () => {
    const message =
      'Not enough space on the drive: this wave needs 86.0 GB and 50.0 GB is free (1.0 GB is kept free).';
    downloadImages.mockResolvedValue({
      success: false,
      total: 0,
      copied: 0,
      errors: [message],
      reason: 'not-enough-space',
      neededBytes: 86e9,
      freeBytes: 50e9,
    });
    renderPage();
    await screen.findAllByTestId('wave-row');

    fireEvent.click(screen.getAllByText('Download')[1]);

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('says so when the download fails outright', async () => {
    downloadImages.mockRejectedValue(new Error('disk full'));
    renderPage();
    await screen.findAllByTestId('wave-row');

    fireEvent.click(screen.getAllByText('Download')[1]);

    expect(
      await screen.findByText('Wave 1 of Exp 1: download failed: disk full.')
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Download' })[1]
    ).toBeEnabled();
  });

  it('says nothing when the operator cancels the folder dialog', async () => {
    downloadImages.mockResolvedValue({
      success: false,
      total: 0,
      copied: 0,
      errors: [],
      reason: 'cancelled',
    });
    renderPage();
    await screen.findAllByTestId('wave-row');

    fireEvent.click(screen.getAllByText('Download')[1]);

    await waitFor(() => expect(downloadImages).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.getAllByRole('button', { name: 'Download' })[1]
      ).toBeEnabled()
    );
    expect(screen.queryByText(/^Wave 1 of Exp 1:/)).toBeNull();
  });

  it('says what stopped a download part-way, and how much was copied', async () => {
    downloadImages.mockResolvedValue({
      success: false,
      total: 1720,
      copied: 600,
      errors: ['ENOSPC: no space left on device'],
      savedTo: '/media/op/LAB_USB/Exp 1',
      reason: 'failed',
    });
    renderPage();
    await screen.findAllByTestId('wave-row');

    fireEvent.click(screen.getAllByText('Download')[1]);

    expect(
      await screen.findByText(
        'Wave 1 of Exp 1: download stopped: ENOSPC: no space left on device. 600 of 1720 images were copied before it stopped. Saved to /media/op/LAB_USB/Exp 1.'
      )
    ).toBeInTheDocument();
  });

  it('shows the error, not "No image files found", when the download errors', async () => {
    downloadImages.mockResolvedValue({
      success: false,
      total: 0,
      copied: 0,
      errors: ['database is locked'],
    });
    renderPage();
    await screen.findAllByTestId('wave-row');

    fireEvent.click(screen.getAllByText('Download')[1]);

    expect(
      await screen.findByText(
        'Wave 1 of Exp 1: download failed: database is locked.'
      )
    ).toBeInTheDocument();
  });

  it("disables every row's Download while one download runs", async () => {
    let finish!: (value: unknown) => void;
    downloadImages.mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    );
    renderPage();
    await screen.findAllByTestId('wave-row');

    fireEvent.click(screen.getAllByText('Download')[1]);

    for (const button of screen.getAllByRole('button', { name: 'Download' })) {
      expect(button).toBeDisabled();
    }
    await act(async () =>
      finish({ success: true, total: 1, copied: 1, errors: [] })
    );
    for (const button of screen.getAllByRole('button', { name: 'Download' })) {
      expect(button).toBeEnabled();
    }
  });

  it('disables Download while a scan is in progress', async () => {
    getScanStatus.mockResolvedValue({ isActive: true });
    renderPage();
    await screen.findAllByTestId('wave-row');

    await waitFor(() => {
      for (const button of screen.getAllByRole('button', {
        name: 'Download',
      })) {
        expect(button).toBeDisabled();
      }
    });
  });

  it('shows the running download as a bar until its last event', async () => {
    renderPage();
    await screen.findAllByTestId('wave-row');
    const progress = {
      experimentId: 'exp-1',
      experimentName: 'Exp 1',
      waveNumber: 1,
      filesDone: 430,
      filesTotal: 1720,
      bytesDone: 21.5e9,
      bytesTotal: 86e9,
      done: false,
    };

    act(() => emitProgress(progress));

    expect(
      screen.getByRole('progressbar', { name: 'Downloading Exp 1, wave 1' })
    ).toHaveAttribute('aria-valuenow', '25');
    for (const button of screen.getAllByRole('button', { name: 'Download' })) {
      expect(button).toBeDisabled();
    }

    // The last event ends the bar even when not every file was done, e.g.
    // the drive was unplugged.
    act(() => emitProgress({ ...progress, filesDone: 600, done: true }));

    expect(screen.queryByRole('progressbar')).toBeNull();
    for (const button of screen.getAllByRole('button', { name: 'Download' })) {
      expect(button).toBeEnabled();
    }
  });

  it('asks for the page clicked', async () => {
    browseWaves.mockImplementation(wavesOf(25));
    renderPage();
    await screen.findAllByTestId('wave-row');

    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));

    await waitFor(() =>
      expect(rowTexts()[0]).toBe('Wave 20 · Exp 20 · Dr Lee')
    );
    expect(browseWaves).toHaveBeenLastCalledWith({
      page: 2,
      filters: undefined,
    });
    expect(screen.getAllByTestId('wave-row')).toHaveLength(5);
  });

  it('searches from the first page after the typing pause', async () => {
    browseWaves.mockImplementation(wavesOf(25));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage();
    await screen.findAllByTestId('wave-row');
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    await waitFor(() => expect(browseWaves).toHaveBeenCalledTimes(2));

    fireEvent.change(screen.getByLabelText('Experiment'), {
      target: { value: 'max' },
    });
    expect(browseWaves).toHaveBeenCalledTimes(2);
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(browseWaves).toHaveBeenCalledTimes(3);
    expect(browseWaves).toHaveBeenLastCalledWith({
      page: 0,
      filters: { experimentName: 'max' },
    });
  });

  it('ignores a slow reply that arrives after a newer one', async () => {
    browseWaves.mockImplementation(wavesOf(25));
    renderPage();
    await screen.findAllByTestId('wave-row');

    let releaseSlow!: () => void;
    browseWaves.mockImplementationOnce(
      (params: { page?: number }) =>
        new Promise((resolve) => {
          releaseSlow = () => resolve(wavesOf(25)(params));
        })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));
    await waitFor(() =>
      expect(rowTexts()[0]).toBe('Wave 20 · Exp 20 · Dr Lee')
    );

    await act(async () => {
      releaseSlow();
    });

    expect(rowTexts()[0]).toBe('Wave 20 · Exp 20 · Dr Lee');
  });

  it('says when the waves could not be loaded', async () => {
    browseWaves.mockResolvedValue({
      success: false,
      error: 'database is locked',
    });
    renderPage();

    expect(await screen.findByText("Couldn't load waves")).toBeInTheDocument();
    expect(screen.getByText('database is locked')).toBeInTheDocument();
  });
});
