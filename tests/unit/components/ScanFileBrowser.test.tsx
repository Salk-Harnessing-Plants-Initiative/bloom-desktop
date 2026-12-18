/**
 * Tests for the Scan Files panel on Capture Scan.
 *
 * The panel shows the current scan session's images, 10 per page, with
 * Previous and Next. It must not list anything before a session exists, must
 * not keep reloading while idle, and must point operators to Browse Scans for
 * earlier sessions without getting around the sidebar's navigation lock.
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

const SESSION = '/data/bloom/graviscan/Exp_wave0_20261217T150000';

const listScanFiles = vi.fn();
let scanCompleteHandler: (() => void) | null = null;

function makeFiles(n: number, from = 0) {
  return Array.from({ length: n }, (_, j) => {
    const i = from + j;
    return {
      name: `img${i}.tif`,
      path: `/data/exp/img${i}.tif`,
      size: 1024,
      modifiedAt: new Date(2026, 11, 1, 12, 0, 59 - (i % 60)).toISOString(),
      folder: 'exp',
    };
  });
}

/** Stand-in for the main process: a session of `total` images, paged by 10. */
function sessionOf(total: number) {
  return async (_dir: string, page = 0) => {
    const last = Math.max(0, Math.ceil(total / 10) - 1);
    const p = Math.min(page, last);
    const count = Math.max(0, Math.min(10, total - p * 10));
    return { success: true, files: makeFiles(count, p * 10), total, page: p };
  };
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
              sessionDir={'sessionDir' in p ? (p.sessionDir ?? null) : SESSION}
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

async function clickAndFlush(label: string) {
  fireEvent.click(screen.getByText(label));
  await flush();
}

function shownNames() {
  return screen.getAllByText(/^img\d+\.tif$/).map((el) => el.textContent);
}

function range(from: number, to: number) {
  return Array.from({ length: to - from }, (_, i) => `img${from + i}.tif`);
}

beforeEach(() => {
  vi.useFakeTimers();
  uploadStatus = 'idle';
  scanCompleteHandler = null;
  listScanFiles.mockReset();
  listScanFiles.mockImplementation(sessionOf(3));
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
  it('lists nothing before a session exists', async () => {
    renderPanel({ sessionDir: null });
    await flush();

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });

    expect(listScanFiles).not.toHaveBeenCalled();
    expect(
      screen.getByText('No scans in this session yet')
    ).toBeInTheDocument();
    expect(
      screen.getByText('See all scans in Browse Scans')
    ).toBeInTheDocument();
  });

  it('does not list anything on a scan-complete event without a session', async () => {
    renderPanel({ sessionDir: null });
    await flush();

    await act(async () => {
      scanCompleteHandler?.();
    });

    expect(listScanFiles).not.toHaveBeenCalled();
  });

  it('shows the empty-session message when the session has no images yet', async () => {
    listScanFiles.mockImplementation(sessionOf(0));
    renderPanel();
    await flush();

    expect(
      screen.getByText('No scans in this session yet')
    ).toBeInTheDocument();
  });

  it('loads the session list once when it opens', async () => {
    renderPanel();
    await flush();

    expect(listScanFiles).toHaveBeenCalledTimes(1);
    expect(listScanFiles).toHaveBeenCalledWith(SESSION, 0);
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
    expect(listScanFiles).toHaveBeenLastCalledWith('/data/exp', 0);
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

    expect(listScanFiles).toHaveBeenCalledTimes(1);
    expect(listScanFiles).toHaveBeenLastCalledWith('/data/new-session', 0);

    rerenderWith({ sessionDir: '/data/next-session' });
    await flush();

    expect(listScanFiles).toHaveBeenCalledTimes(2);
    expect(listScanFiles).toHaveBeenLastCalledWith('/data/next-session', 0);
  });

  it('shows the first 10 images and the session count', async () => {
    listScanFiles.mockImplementation(sessionOf(25));
    renderPanel();
    await flush();

    expect(shownNames()).toEqual(range(0, 10));
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(
      screen.getByText(/Images 1–10 of 25 in this\s+session/)
    ).toBeInTheDocument();
  });

  it('pages through the session with Next and Previous', async () => {
    listScanFiles.mockImplementation(sessionOf(25));
    renderPanel();
    await flush();

    expect(screen.getByText('Previous')).toBeDisabled();

    await clickAndFlush('Next');
    expect(listScanFiles).toHaveBeenLastCalledWith(SESSION, 1);
    expect(shownNames()).toEqual(range(10, 20));
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();

    await clickAndFlush('Next');
    expect(shownNames()).toEqual(range(20, 25));
    expect(
      screen.getByText(/Images 21–25 of 25 in this\s+session/)
    ).toBeInTheDocument();
    expect(screen.getByText('Next')).toBeDisabled();

    await clickAndFlush('Previous');
    expect(listScanFiles).toHaveBeenLastCalledWith(SESSION, 1);
    expect(shownNames()).toEqual(range(10, 20));
  });

  it('disables both buttons when the session fits on one page', async () => {
    renderPanel();
    await flush();

    expect(screen.getByText('Previous')).toBeDisabled();
    expect(screen.getByText('Next')).toBeDisabled();
  });

  it('keeps the page it is on while polling during a scan', async () => {
    listScanFiles.mockImplementation(sessionOf(25));
    renderPanel({ isScanning: true });
    await flush();
    await clickAndFlush('Next');

    await act(async () => {
      vi.advanceTimersByTime(4_000);
    });

    expect(listScanFiles).toHaveBeenLastCalledWith(SESSION, 1);
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();
  });

  it('goes back to the first page when a new session starts', async () => {
    listScanFiles.mockImplementation(sessionOf(25));
    const { rerenderWith } = renderPanel();
    await flush();
    await clickAndFlush('Next');

    rerenderWith({ sessionDir: '/data/next-session' });
    await flush();

    expect(listScanFiles).toHaveBeenLastCalledWith('/data/next-session', 0);
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
  });

  it('shows the page the main process returned when asked past the end', async () => {
    // The session shrank to one page while the operator was on page 2.
    let total = 25;
    listScanFiles.mockImplementation((dir: string, page?: number) =>
      sessionOf(total)(dir, page)
    );
    renderPanel();
    await flush();
    await clickAndFlush('Next');

    total = 4;
    await act(async () => {
      scanCompleteHandler?.();
    });
    await flush();

    expect(screen.getByText('Page 1 of 1')).toBeInTheDocument();
    expect(shownNames()).toEqual(range(0, 4));
  });

  it('ignores a slow reply that arrives after a newer one', async () => {
    let releaseSlow!: (v: unknown) => void;
    listScanFiles.mockImplementation(sessionOf(25));
    renderPanel();
    await flush();

    // The scan-complete reload (page 1) is slow; Next (page 2) answers first.
    listScanFiles.mockImplementationOnce(
      () => new Promise((resolve) => (releaseSlow = resolve))
    );
    await act(async () => {
      scanCompleteHandler?.();
    });
    await clickAndFlush('Next');
    expect(shownNames()).toEqual(range(10, 20));

    await act(async () => {
      releaseSlow(await sessionOf(25)(SESSION, 0));
    });
    await flush();

    expect(shownNames()).toEqual(range(10, 20));
  });

  it('links to Browse Scans', async () => {
    renderPanel();
    await flush();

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
