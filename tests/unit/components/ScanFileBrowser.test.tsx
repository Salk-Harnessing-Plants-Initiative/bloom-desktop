/**
 * Tests for the Scan Files panel on Capture Scan.
 *
 * The panel must not keep reloading while idle, must never show more than
 * 10 files, and must point operators to Browse Scans for older ones without
 * getting around the sidebar's navigation lock.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ScanFileBrowser } from '../../../src/renderer/components/graviscan/ScanFileBrowser';
import type { AutoUploadStatus } from '../../../src/renderer/contexts/UploadStatusContext';

let uploadStatus: AutoUploadStatus = 'idle';
vi.mock('../../../src/renderer/contexts/UploadStatusContext', () => ({
  useUploadStatus: () => ({ autoUploadStatus: uploadStatus }),
}));

const listScanFiles = vi.fn();
let scanCompleteHandler: (() => void) | null = null;

function makeFiles(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    name: `img${i}.tif`,
    path: `/data/exp/img${i}.tif`,
    size: 1024,
    modifiedAt: new Date(2026, 11, 1, 12, 0, n - i).toISOString(),
    folder: 'exp',
  }));
}

function renderPanel(
  props: { isScanning?: boolean; sessionDir?: string | null } = {}
) {
  const ui = (p: typeof props) => (
    <MemoryRouter initialEntries={['/graviscan']}>
      <Routes>
        <Route
          path="/graviscan"
          element={
            <ScanFileBrowser
              isScanning={p.isScanning ?? false}
              sessionDir={p.sessionDir ?? null}
            />
          }
        />
        <Route path="/browse-scans" element={<div>Browse Scans page</div>} />
      </Routes>
    </MemoryRouter>
  );
  const result = render(ui(props));
  return {
    ...result,
    rerenderWith: (p: typeof props) => result.rerender(ui(p)),
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  uploadStatus = 'idle';
  scanCompleteHandler = null;
  listScanFiles.mockReset();
  listScanFiles.mockResolvedValue({ success: true, files: makeFiles(3) });
  Object.defineProperty(window, 'electron', {
    value: {
      graviscan: {
        listScanFiles,
        openFolder: vi.fn(),
        onScanComplete: (cb: () => void) => {
          scanCompleteHandler = cb;
          return () => {
            scanCompleteHandler = null;
          };
        },
      },
    },
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ScanFileBrowser', () => {
  it('loads the list once when it opens', async () => {
    renderPanel();
    await flush();

    expect(listScanFiles).toHaveBeenCalledTimes(1);
    expect(screen.getByText('img0.tif')).toBeInTheDocument();
  });

  it('does not reload while idle', async () => {
    renderPanel();
    await flush();

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });

    expect(listScanFiles).toHaveBeenCalledTimes(1);
  });

  it('reloads every 2 seconds while scanning', async () => {
    renderPanel({ isScanning: true, sessionDir: '/data/exp' });
    await flush();
    expect(listScanFiles).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(6_000);
    });

    expect(listScanFiles).toHaveBeenCalledTimes(4);
    expect(listScanFiles).toHaveBeenLastCalledWith('/data/exp');
  });

  it('stops reloading when the scan ends', async () => {
    const { rerenderWith } = renderPanel({
      isScanning: true,
      sessionDir: '/data/exp',
    });
    await flush();
    rerenderWith({ isScanning: false, sessionDir: '/data/exp' });
    await flush();
    const calls = listScanFiles.mock.calls.length;

    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });

    expect(listScanFiles).toHaveBeenCalledTimes(calls);
  });

  it('reloads once when a scan completes', async () => {
    renderPanel();
    await flush();

    await act(async () => {
      scanCompleteHandler?.();
    });

    expect(listScanFiles).toHaveBeenCalledTimes(2);
  });

  it('reloads when the session folder changes', async () => {
    const { rerenderWith } = renderPanel({ sessionDir: null });
    await flush();

    rerenderWith({ sessionDir: '/data/new-session' });
    await flush();

    expect(listScanFiles).toHaveBeenCalledTimes(2);
    expect(listScanFiles).toHaveBeenLastCalledWith('/data/new-session');
  });

  it('never shows more than 10 files', async () => {
    listScanFiles.mockResolvedValue({ success: true, files: makeFiles(25) });
    renderPanel();
    await flush();

    expect(screen.getAllByText(/^img\d+\.tif$/)).toHaveLength(10);
  });

  it('says only the latest 10 are shown and links to Browse Scans', async () => {
    renderPanel();
    await flush();

    expect(screen.getByText('Showing the latest 10 files')).toBeInTheDocument();
    fireEvent.click(screen.getByText('See all scans in Browse Scans'));
    expect(screen.getByText('Browse Scans page')).toBeInTheDocument();
  });

  it('disables the Browse Scans link while scanning', async () => {
    renderPanel({ isScanning: true, sessionDir: '/data/exp' });
    await flush();

    const link = screen.getByText('See all scans in Browse Scans');
    expect(link.closest('a')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(link);
    expect(screen.queryByText('Browse Scans page')).not.toBeInTheDocument();
  });

  it.each<AutoUploadStatus>(['waiting', 'uploading'])(
    'disables the Browse Scans link while an upload is %s',
    async (status) => {
      uploadStatus = status;
      renderPanel();
      await flush();

      const link = screen.getByText('See all scans in Browse Scans');
      expect(link.closest('a')).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(link);
      expect(screen.queryByText('Browse Scans page')).not.toBeInTheDocument();
    }
  );
});
