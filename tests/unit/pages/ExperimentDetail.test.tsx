/**
 * Tests for a GraviScan experiment's page.
 *
 * The header comes from the experiment and its sessions. Images come 10 per
 * page from the main process, filtered by scanner and wave. A preview is
 * loaded only when a row is expanded, and closes when the page changes.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import {
  ExperimentDetail,
  formatWaveCycles,
} from '../../../src/renderer/ExperimentDetail';
import type {
  ExperimentDetailHeader,
  ExperimentImageRow,
  ExperimentImagesQuery,
  DownloadProgress,
} from '../../../src/types/graviscan';

const getExperimentDetail = vi.fn();
const listExperimentImages = vi.fn();
const readScanImage = vi.fn();
const downloadImages = vi.fn();
let emitProgress: (progress: DownloadProgress) => void = () => {};
const onDownloadProgress = vi.fn(
  (callback: (progress: DownloadProgress) => void) => {
    emitProgress = callback;
    return () => {};
  }
);

const HEADER: ExperimentDetailHeader = {
  id: 'exp-1',
  name: 'GA-Root',
  species: 'Arabidopsis',
  scientistName: 'Dr Lee',
  accessionName: 'Col-0 set',
  phenotypers: ['Pat', 'Quinn'],
  waves: [
    { waveNumber: 0, cycles: [96] },
    { waveNumber: 2, cycles: [106, 1] },
  ],
  scanners: [
    { id: 'sc-1', name: 'Scanner 1' },
    { id: 'sc-2', name: 'Scanner 2' },
  ],
  verificationStatusMap: { 'sc-1:00': 'needs_review' },
};

function image(i: number): ExperimentImageRow {
  return {
    id: `img-${i}`,
    path: `/data/exp/img_S1_${i}.tif`,
    filename: `img_S1_${i}.tif`,
    status: 'pending',
    scannerId: 'sc-1',
    plateIndex: '00',
    plateBarcode: null,
    captureDate: new Date(2026, 11, 1).toISOString(),
    waveNumber: 0,
    cycleNumber: 1,
    gridMode: '4grid',
    transplantDate: null,
    customNote: null,
  };
}

/** Stand-in for the main process: `total` images, 10 per page. */
function imagesOf(total: number) {
  return async (query: ExperimentImagesQuery) => {
    const last = Math.max(0, Math.ceil(total / 10) - 1);
    const page = Math.min(query.page ?? 0, last);
    const count = Math.max(0, Math.min(10, total - page * 10));
    return {
      success: true,
      data: {
        images: Array.from({ length: count }, (_, j) => image(page * 10 + j)),
        total,
        page,
      },
    };
  };
}

function renderPage(url = '/browse-scans/exp-1') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/browse-scans/:experimentId"
          element={<ExperimentDetail />}
        />
      </Routes>
    </MemoryRouter>
  );
}

const shownFiles = () =>
  screen
    .getAllByTestId('image-row')
    .map((r) => r.textContent?.match(/img_S1_\d+\.tif/)?.[0]);

beforeEach(() => {
  getExperimentDetail.mockReset();
  getExperimentDetail.mockResolvedValue({ success: true, data: HEADER });
  listExperimentImages.mockReset();
  listExperimentImages.mockImplementation(imagesOf(25));
  readScanImage.mockReset();
  downloadImages.mockReset();
  downloadImages.mockResolvedValue({
    success: true,
    total: 25,
    copied: 25,
    savedTo: '/home/op/Downloads/GA-Root',
  });
  vi.spyOn(window, 'alert').mockImplementation(() => {});
  readScanImage.mockResolvedValue({
    success: true,
    dataUri: 'data:image/png;base64,AA',
  });
  Object.defineProperty(window, 'electron', {
    value: {
      database: {
        graviscans: { getExperimentDetail, listExperimentImages },
        experiments: {
          listGraviMetadata: vi
            .fn()
            .mockResolvedValue({ success: true, data: [] }),
        },
        graviPlateAccessions: {
          listFiles: vi.fn().mockResolvedValue({ success: true, data: [] }),
        },
      },
      graviscan: { readScanImage, downloadImages, onDownloadProgress },
    },
    writable: true,
    configurable: true,
  });
});

describe('formatWaveCycles', () => {
  it('lists each session of the wave', () => {
    expect(formatWaveCycles({ waveNumber: 2, cycles: [106, 1] })).toBe(
      'Wave 2: 106 + 1 cycles'
    );
    expect(formatWaveCycles({ waveNumber: 3, cycles: [1] })).toBe(
      'Wave 3: 1 cycle'
    );
  });
});

describe('ExperimentDetail', () => {
  it('shows the header from the experiment and its sessions', async () => {
    renderPage();

    expect(await screen.findByText('GA-Root')).toBeInTheDocument();
    expect(screen.getByText('Dr Lee')).toBeInTheDocument();
    expect(screen.getByText('Pat, Quinn')).toBeInTheDocument();
    expect(screen.getByText('Col-0 set')).toBeInTheDocument();
    expect(
      screen.getByText('Wave 0: 96 cycles · Wave 2: 106 + 1 cycles')
    ).toBeInTheDocument();
  });

  it('asks for the first page of all images when opened without a wave', async () => {
    renderPage();
    await screen.findAllByTestId('image-row');

    expect(listExperimentImages).toHaveBeenCalledTimes(1);
    expect(listExperimentImages).toHaveBeenCalledWith({
      experimentId: 'exp-1',
      scannerId: null,
      waveNumber: null,
      page: 0,
    });
    expect(screen.getAllByTestId('image-row')).toHaveLength(10);
  });

  it('starts with the wave from the link selected', async () => {
    renderPage('/browse-scans/exp-1?wave=2');
    await screen.findAllByTestId('image-row');

    expect(listExperimentImages).toHaveBeenCalledWith({
      experimentId: 'exp-1',
      scannerId: null,
      waveNumber: 2,
      page: 0,
    });
    expect(screen.getByText('Wave 2')).toHaveClass('bg-purple-600');
  });

  it('asks for the first page of a scanner when its chip is clicked', async () => {
    renderPage();
    await screen.findAllByTestId('image-row');
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    await waitFor(() => expect(listExperimentImages).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByText('Scanner 2'));

    await waitFor(() =>
      expect(listExperimentImages).toHaveBeenLastCalledWith({
        experimentId: 'exp-1',
        scannerId: 'sc-2',
        waveNumber: null,
        page: 0,
      })
    );
  });

  it('pages through the images', async () => {
    renderPage();
    await screen.findAllByTestId('image-row');

    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));

    await waitFor(() => expect(shownFiles()[0]).toBe('img_S1_20.tif'));
    expect(screen.getAllByTestId('image-row')).toHaveLength(5);
    expect(screen.getByText(/21–25 of\s+25 images/)).toBeInTheDocument();
  });

  it('marks images that need review, from the plate verification', async () => {
    renderPage();
    await screen.findAllByTestId('image-row');

    const rows = screen.getAllByTestId('image-row');
    for (const row of rows) {
      expect(within(row).getByText('Needs Review')).toBeInTheDocument();
    }
  });

  it('downloads every wave of the experiment in one click', async () => {
    renderPage();
    const button = await screen.findByRole('button', {
      name: 'Download all waves',
    });

    fireEvent.click(button);

    await waitFor(() =>
      expect(window.alert).toHaveBeenCalledWith(
        'Downloaded 25 of 25 images (all waves).\nSaved to: /home/op/Downloads/GA-Root'
      )
    );
    expect(downloadImages).toHaveBeenCalledWith({
      experimentId: 'exp-1',
      experimentName: 'GA-Root',
    });
  });

  it('says so when the download fails outright', async () => {
    downloadImages.mockRejectedValue(new Error('disk full'));
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Download all waves' })
    );

    await waitFor(() =>
      expect(window.alert).toHaveBeenCalledWith('Download failed: disk full')
    );
    expect(
      screen.getByRole('button', { name: 'Download all waves' })
    ).toBeEnabled();
  });

  it('shows the progress of its own all-waves download, and not of others', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'Download all waves' });
    const progress = {
      experimentName: 'GA-Root',
      filesDone: 1234,
      filesTotal: 1720,
      bytesDone: 12.3e9,
      bytesTotal: 86e9,
    };

    act(() => emitProgress({ ...progress, experimentId: 'exp-2' }));
    act(() =>
      emitProgress({ ...progress, experimentId: 'exp-1', waveNumber: 2 })
    );
    expect(screen.queryByTestId('download-progress')).toBeNull();

    act(() => emitProgress({ ...progress, experimentId: 'exp-1' }));
    const bar = screen.getByTestId('download-progress');
    expect(bar).toHaveTextContent(
      '14% · 1,234 of 1,720 files · 12.3 GB of 86.0 GB'
    );
    expect(screen.getByRole('button', { name: 'Downloading…' })).toBeDisabled();

    act(() =>
      emitProgress({
        ...progress,
        experimentId: 'exp-1',
        filesDone: 1720,
        bytesDone: 86e9,
      })
    );
    expect(screen.queryByTestId('download-progress')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Download all waves' })
    ).toBeEnabled();
  });

  it('keeps Download all waves disabled until the download ends', async () => {
    let finish!: (value: unknown) => void;
    downloadImages.mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Download all waves' })
    );

    expect(screen.getByRole('button', { name: 'Downloading…' })).toBeDisabled();
    await act(async () =>
      finish({ success: true, total: 1, copied: 1, errors: [] })
    );
    expect(
      screen.getByRole('button', { name: 'Download all waves' })
    ).toBeEnabled();
  });

  it('says why a download was refused', async () => {
    const message =
      'Not enough disk space: this download needs 86.0 GB, 99.0 GB is free and 46.8 GB must stay free.';
    downloadImages.mockResolvedValue({
      success: false,
      total: 0,
      copied: 0,
      errors: [message],
      reason: 'not-enough-space',
      neededBytes: 86e9,
      freeBytes: 99e9,
    });
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Download all waves' })
    );

    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message));
  });

  it('marks the experiment as needing review in the header, from the plates it already has', async () => {
    renderPage();
    const heading = await screen.findByRole('heading', { name: /GA-Root/ });

    expect(within(heading).getByText('Needs Review')).toBeInTheDocument();
  });

  it('shows no review mark in the header when no plate needs review', async () => {
    getExperimentDetail.mockResolvedValue({
      success: true,
      data: { ...HEADER, verificationStatusMap: { 'sc-1:00': 'unreadable' } },
    });
    renderPage();
    const heading = await screen.findByRole('heading', { name: /GA-Root/ });

    expect(within(heading).queryByText('Needs Review')).toBeNull();
  });

  it('loads a preview only when a row is expanded, and closes it on page change', async () => {
    renderPage();
    await screen.findAllByTestId('image-row');
    expect(readScanImage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('img_S1_3.tif'));
    expect(await screen.findByAltText('img_S1_3.tif')).toBeInTheDocument();
    expect(readScanImage).toHaveBeenCalledTimes(1);
    expect(readScanImage).toHaveBeenCalledWith('/data/exp/img_S1_3.tif');

    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    await waitFor(() => expect(shownFiles()[0]).toBe('img_S1_10.tif'));
    fireEvent.click(screen.getByRole('button', { name: 'Page 1' }));
    await waitFor(() => expect(shownFiles()[0]).toBe('img_S1_0.tif'));

    // Back on page 1, the row it was on is closed.
    expect(screen.queryByAltText('img_S1_3.tif')).not.toBeInTheDocument();
    expect(screen.queryByText('Capture Date:')).not.toBeInTheDocument();
    expect(readScanImage).toHaveBeenCalledTimes(1);
  });

  it('ignores a slow reply that arrives after a newer one', async () => {
    renderPage();
    await screen.findAllByTestId('image-row');

    let releaseSlow!: () => void;
    listExperimentImages.mockImplementationOnce(
      (query: ExperimentImagesQuery) =>
        new Promise((resolve) => {
          releaseSlow = () => resolve(imagesOf(25)(query));
        })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));
    await waitFor(() => expect(shownFiles()[0]).toBe('img_S1_20.tif'));

    await act(async () => {
      releaseSlow();
    });

    expect(shownFiles()[0]).toBe('img_S1_20.tif');
  });

  it('says when the images could not be loaded', async () => {
    listExperimentImages.mockResolvedValue({
      success: false,
      error: 'database is locked',
    });
    renderPage();

    expect(await screen.findByText("Couldn't load images")).toBeInTheDocument();
    expect(screen.getByText('database is locked')).toBeInTheDocument();
  });
});
