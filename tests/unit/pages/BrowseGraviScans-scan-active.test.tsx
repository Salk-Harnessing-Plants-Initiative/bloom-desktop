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

const ACTIVE = { success: true, data: { isActive: true } };
const IDLE = { success: true, data: { isActive: false } };
const EVENTS = [
  'ScanStarted',
  'IntervalStart',
  'IntervalComplete',
  'Cancelled',
  'VerifyComplete',
  'ScanError',
];

describe('BrowseGraviScans during a scan', () => {
  let listeners: Record<string, Array<(data?: unknown) => void>>;
  let getScanStatus: ReturnType<typeof vi.fn>;
  let downloadImages: ReturnType<typeof vi.fn>;

  function fire(event: string) {
    act(() => {
      (listeners[event] ?? []).forEach((cb) => cb({}));
    });
  }

  beforeEach(() => {
    listeners = {};
    getScanStatus = vi.fn().mockResolvedValue(IDLE);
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
    const gravi: Record<string, unknown> = {
      getScanStatus,
      downloadImages,
      uploadAllScans: vi.fn(),
      onUploadProgress: vi.fn(() => vi.fn()),
    };
    for (const name of EVENTS) {
      gravi[`on${name}`] = vi.fn((cb: (data?: unknown) => void) => {
        (listeners[name] ??= []).push(cb);
        return vi.fn();
      });
    }
    win.electron.gravi = gravi;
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
    getScanStatus.mockResolvedValue(ACTIVE);
    renderPage();
    await screen.findByText('Drought Study');
    await waitFor(() => expect(download()).toBeDisabled());
    expect(download()).toHaveTextContent('Scan in progress…');
    expect(download()).toHaveAttribute(
      'title',
      'Download is available once the scan has finished.'
    );
  });

  it('notices a single scan starting and ending, for Download and Box backup', async () => {
    renderPage();
    await screen.findByText('Drought Study');
    await waitFor(() => expect(download()).toBeEnabled());

    getScanStatus.mockResolvedValue(ACTIVE);
    fire('ScanStarted');
    await waitFor(() => expect(download()).toBeDisabled());
    expect(
      screen.getByRole('button', { name: /scan in progress\.\.\./i })
    ).toBeDisabled();

    getScanStatus.mockResolvedValue(IDLE);
    fire('VerifyComplete');
    await waitFor(() => expect(download()).toBeEnabled());
    expect(
      screen.getByRole('button', { name: /^backup to box$/i })
    ).toBeEnabled();
  });

  it("shows the main process's refusal as the download result", async () => {
    downloadImages.mockResolvedValue({
      success: false,
      error: 'A scan is in progress. Download the images once it has finished.',
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Drought Study');
    await waitFor(() => expect(download()).toBeEnabled());

    await user.click(download());
    expect(
      await screen.findByText(
        /A scan is in progress\. Download the images once it has finished\./
      )
    ).toBeInTheDocument();
  });
});
