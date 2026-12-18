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
import type { WaveRow } from '../../../src/types/graviscan';

const browseWaves = vi.fn();
const downloadImages = vi.fn();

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
    <MemoryRouter initialEntries={['/browse-scans']}>
      <Routes>
        <Route path="/browse-scans" element={<BrowseGraviScans />} />
        <Route path="/browse-scans/:experimentId" element={<Location />} />
      </Routes>
    </MemoryRouter>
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
  downloadImages.mockResolvedValue({ copied: 4, total: 4, savedTo: '/tmp/x' });
  vi.spyOn(window, 'alert').mockImplementation(() => {});
  Object.defineProperty(window, 'electron', {
    value: {
      database: { graviscans: { browseWaves } },
      graviscan: {
        downloadImages,
        getScanStatus: vi.fn().mockResolvedValue({ isActive: false }),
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
