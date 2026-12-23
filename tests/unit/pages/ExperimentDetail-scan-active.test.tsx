/**
 * GraviScan Experiment Details during a scan: wave metadata Link and Unlink
 * are disabled, because the session's QR check reads the wave's link when
 * the scan ends (#584). Reached from Browse GraviScans, which stays open
 * during a scan.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ExperimentDetail } from '../../../src/renderer/ExperimentDetail';
import { WaveMetadataLinksProvider } from '../../../src/renderer/contexts/WaveMetadataLinksContext';
import { UNAVAILABLE_DURING_SCAN_HINT } from '../../../src/renderer/graviscan/scan-lock';
import { METADATA_LINK_DURING_SCAN } from '../../../src/types/graviscan';

describe('ExperimentDetail during a GraviScan scan', () => {
  let listeners: Array<() => void>;
  let getScanActivity: ReturnType<typeof vi.fn>;
  let linkGraviMetadata: ReturnType<typeof vi.fn>;
  let unlinkGraviMetadata: ReturnType<typeof vi.fn>;

  async function announce(busy: boolean) {
    getScanActivity.mockResolvedValue({ success: true, data: { busy } });
    await act(async () => listeners.forEach((cb) => cb()));
  }

  beforeEach(() => {
    listeners = [];
    getScanActivity = vi
      .fn()
      .mockResolvedValue({ success: true, data: { busy: false } });
    linkGraviMetadata = vi.fn().mockResolvedValue({ success: true });
    unlinkGraviMetadata = vi.fn().mockResolvedValue({ success: true });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = global.window as any;
    win.electron.database.experiments = {
      get: vi.fn().mockResolvedValue({
        success: true,
        data: {
          id: 'exp-1',
          name: 'Drought Study',
          scientist: { name: 'Dr. Smith' },
        },
      }),
      listGraviMetadata: vi.fn().mockResolvedValue({
        success: true,
        data: [
          {
            wave_number: 2,
            accession_id: 'acc-1',
            accession: { id: 'acc-1', name: 'batch3.xlsx' },
          },
        ],
      }),
      linkGraviMetadata,
      unlinkGraviMetadata,
    };
    win.electron.database.graviscans = {
      experimentDetail: vi.fn().mockResolvedValue({
        success: true,
        data: { scans: [], verificationStatusMap: {} },
      }),
    };
    win.electron.database.graviPlateAccessions = {
      listFiles: vi.fn().mockResolvedValue({
        success: true,
        data: [{ id: 'acc-2', name: 'other.xlsx' }],
      }),
    };
    win.electron.gravi = {
      readScanImage: vi.fn(),
      getScanActivity,
      onScanActivityChanged: vi.fn((cb: () => void) => {
        listeners.push(cb);
        return () => {};
      }),
    };
  });

  function renderPage() {
    return render(
      <WaveMetadataLinksProvider>
        <MemoryRouter initialEntries={['/graviscan-experiment/exp-1']}>
          <Routes>
            <Route
              path="/graviscan-experiment/:experimentId"
              element={<ExperimentDetail />}
            />
          </Routes>
        </MemoryRouter>
      </WaveMetadataLinksProvider>
    );
  }

  const linkButton = () => screen.getByRole('button', { name: /^link$/i });
  const unlinkButton = () => screen.getByRole('button', { name: /^unlink$/i });

  it('disables Link and Unlink while a scan is running, and says why', async () => {
    getScanActivity.mockResolvedValue({ success: true, data: { busy: true } });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(/wave 2: batch3\.xlsx/i);

    await waitFor(() => expect(linkButton()).toBeDisabled());
    expect(unlinkButton()).toBeDisabled();
    expect(linkButton()).toHaveAttribute('title', UNAVAILABLE_DURING_SCAN_HINT);
    expect(unlinkButton()).toHaveAttribute(
      'title',
      UNAVAILABLE_DURING_SCAN_HINT
    );

    await user.click(unlinkButton());
    await user.click(linkButton());
    expect(unlinkGraviMetadata).not.toHaveBeenCalled();
    expect(linkGraviMetadata).not.toHaveBeenCalled();
  });

  it('enables them again once the scan has ended', async () => {
    getScanActivity.mockResolvedValue({ success: true, data: { busy: true } });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(/wave 2: batch3\.xlsx/i);
    await waitFor(() => expect(unlinkButton()).toBeDisabled());

    await announce(false);

    await waitFor(() => expect(unlinkButton()).toBeEnabled());
    expect(unlinkButton()).not.toHaveAttribute('title');
    await user.click(unlinkButton());
    await waitFor(() =>
      expect(unlinkGraviMetadata).toHaveBeenCalledWith('exp-1', 2)
    );
  });

  it("shows the main process's refusal if one still gets through", async () => {
    unlinkGraviMetadata.mockResolvedValue({
      success: false,
      error: METADATA_LINK_DURING_SCAN,
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(/wave 2: batch3\.xlsx/i);
    await waitFor(() => expect(unlinkButton()).toBeEnabled());

    await user.click(unlinkButton());

    expect(
      await screen.findByText(METADATA_LINK_DURING_SCAN)
    ).toBeInTheDocument();
  });
});
