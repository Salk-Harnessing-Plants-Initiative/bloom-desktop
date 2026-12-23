/**
 * GraviScan Browse during a scan: Download (and Box backup) are disabled
 * while a session runs, single or continuous, and the main process's
 * refusal is shown if a download request still gets through.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { BrowseGraviScans } from '../../../src/renderer/BrowseGraviScans';
import { WaveMetadataLinksProvider } from '../../../src/renderer/contexts/WaveMetadataLinksContext';
import { DOWNLOAD_DURING_SCAN } from '../../../src/types/graviscan';

const ACTIVE = { success: true, data: { busy: true } };
const IDLE = { success: true, data: { busy: false } };

describe('BrowseGraviScans during a scan', () => {
  let listeners: Array<() => void>;
  let getScanActivity: ReturnType<typeof vi.fn>;
  let downloadImages: ReturnType<typeof vi.fn>;

  /** The main process announces a change of scan activity. */
  function announce() {
    act(() => {
      listeners.forEach((cb) => cb());
    });
  }

  beforeEach(() => {
    listeners = [];
    getScanActivity = vi.fn().mockResolvedValue(IDLE);
    downloadImages = vi.fn().mockResolvedValue({
      success: true,
      data: { success: true, total: 3, copied: 3, errors: [] },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = global.window as any;
    win.electron.database.graviscans = {
      browseByExperiment: vi.fn().mockResolvedValue({
        success: true,
        data: {
          experiments: [
            {
              id: 'exp-1',
              name: 'Drought Study',
              hasNeedsReview: false,
              scientist: { name: 'Dr. Smith' },
              accession: { id: 'acc-1', name: 'batch3.xlsx' },
              graviScans: [],
            },
          ],
          total: 1,
        },
      }),
    };
    win.electron.database.experiments = {
      listGraviMetadata: vi.fn().mockResolvedValue({ success: true, data: [] }),
    };
    win.electron.gravi = {
      getScanActivity,
      downloadImages,
      uploadAllScans: vi.fn(),
      onUploadProgress: vi.fn(() => vi.fn()),
      onScanActivityChanged: vi.fn((cb: () => void) => {
        listeners.push(cb);
        return vi.fn();
      }),
    };
  });

  function renderPage() {
    return render(
      <WaveMetadataLinksProvider>
        <MemoryRouter>
          <BrowseGraviScans />
        </MemoryRouter>
      </WaveMetadataLinksProvider>
    );
  }

  const download = () =>
    screen.getByRole('button', { name: /^(download|scan in progress…)$/i });

  it('disables Download, reading "Scan in progress…", while a scan runs', async () => {
    getScanActivity.mockResolvedValue(ACTIVE);
    renderPage();
    await screen.findByText('Drought Study');
    await waitFor(() => expect(download()).toBeDisabled());
    expect(download()).toHaveTextContent('Scan in progress…');
    expect(download()).toHaveAttribute(
      'title',
      'Download is available once the scan has finished.'
    );
  });

  it('notices a scan starting and ending, for Download and Box backup', async () => {
    renderPage();
    await screen.findByText('Drought Study');
    await waitFor(() => expect(download()).toBeEnabled());

    getScanActivity.mockResolvedValue(ACTIVE);
    announce();
    await waitFor(() => expect(download()).toBeDisabled());
    expect(
      screen.getByRole('button', { name: /scan in progress\.\.\./i })
    ).toBeDisabled();

    getScanActivity.mockResolvedValue(IDLE);
    announce();
    await waitFor(() => expect(download()).toBeEnabled());
    expect(
      screen.getByRole('button', { name: /^backup to box$/i })
    ).toBeEnabled();
  });

  it("shows the main process's refusal on its own, not as a failure", async () => {
    downloadImages.mockResolvedValue({
      success: false,
      error: DOWNLOAD_DURING_SCAN,
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Drought Study');
    await waitFor(() => expect(download()).toBeEnabled());

    await user.click(download());

    expect(await screen.findByText(DOWNLOAD_DURING_SCAN)).toBeInTheDocument();
    expect(screen.queryByText(/download failed/i)).not.toBeInTheDocument();
  });

  it('keeps "Download failed:" for other errors', async () => {
    downloadImages.mockResolvedValue({ success: false, error: 'Disk full' });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Drought Study');
    await waitFor(() => expect(download()).toBeEnabled());

    await user.click(download());

    expect(
      await screen.findByText('Download failed: Disk full')
    ).toBeInTheDocument();
  });
});
