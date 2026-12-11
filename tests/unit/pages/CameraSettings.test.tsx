/**
 * Unit tests for CameraSettings page layout (Tier 4 style/UX parity, ui-layout spec)
 *
 * TDD: verifies the page adopts the same centered max-w-7xl container pattern
 * as CaptureScan.tsx (folding in the previously-pending align-page-layout-centering
 * change), while confirming the pre-existing two-panel grid/rounded-lg layout is
 * unaffected by this change.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { CameraSettings } from '../../../src/renderer/CameraSettings';

/** The station's Camera Settings page, whatever is chosen on Capture Scan (#483). */
function StationPage({ children }: { children: ReactNode }) {
  return (
    <MemoryRouter initialEntries={['/camera-settings?station=1']}>
      {children}
    </MemoryRouter>
  );
}

// The live preview streams frames over IPC; it isn't under test here.
vi.mock('../../../src/components/Streamer', () => ({
  Streamer: () => <div data-testid="streamer" />,
}));

const mockGetSettings = vi.fn().mockResolvedValue(null);
const mockStopStream = vi.fn().mockResolvedValue(undefined);
const mockConfigure = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSettings.mockResolvedValue(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const win = global.window as any;
  win.electron = {
    ...win.electron,
    camera: {
      getSettings: mockGetSettings,
      stopStream: mockStopStream,
      configure: mockConfigure,
    },
  };
});

describe('CameraSettings page layout', () => {
  it('centers content in a max-w-7xl container matching CaptureScan.tsx', () => {
    const { container } = render(<CameraSettings />, { wrapper: StationPage });

    const shell = container.querySelector('.min-h-screen.bg-gray-50.p-6');
    expect(shell).not.toBeNull();

    const centered = shell?.querySelector('.max-w-7xl.mx-auto.space-y-6');
    expect(centered).not.toBeNull();
  });

  it('uses shadow-sm (not shadow) on both panels', () => {
    const { container } = render(<CameraSettings />, { wrapper: StationPage });

    const grid = container.querySelector('.grid.grid-cols-1.lg\\:grid-cols-2');
    const panels = grid ? Array.from(grid.children) : [];
    expect(panels.length).toBe(2);
    panels.forEach((panel) => {
      expect(panel.className).toContain('bg-white');
      expect(panel.className).toContain('shadow-sm');
      expect(panel.className).not.toMatch(/(?<!-sm)\bshadow\b(?!-sm)/);
    });
  });

  it('keeps the pre-existing two-column grid (unaffected by this change)', () => {
    const { container } = render(<CameraSettings />, { wrapper: StationPage });

    const grid = container.querySelector('.grid.grid-cols-1.lg\\:grid-cols-2');
    expect(grid).not.toBeNull();
  });

  it('keeps Settings form in the left column and Live Preview in the right column', () => {
    render(<CameraSettings />, { wrapper: StationPage });

    const headings = screen.getAllByRole('heading', { level: 2 });
    const headingTexts = headings.map((h) => h.textContent);
    const settingsIndex = headingTexts.indexOf('Settings');
    const previewIndex = headingTexts.indexOf('Live Preview');

    expect(settingsIndex).toBeGreaterThanOrEqual(0);
    expect(previewIndex).toBeGreaterThan(settingsIndex);
  });

  it('does not show camera-selection/auto-detection UI (#338 — moved to Machine Configuration)', () => {
    render(<CameraSettings />, { wrapper: StationPage });

    expect(
      screen.queryByRole('button', { name: /Detect Cameras/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/How to find camera IP address/i)
    ).not.toBeInTheDocument();
  });
});

describe('CameraSettings Apply feedback', () => {
  it('shows "Not applied yet" before anything is applied', async () => {
    render(<CameraSettings />, { wrapper: StationPage });

    expect(await screen.findByText(/Not applied yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/ago/)).not.toBeInTheDocument();
  });

  it('confirms a successful Apply and shows when it was applied', async () => {
    mockConfigure.mockResolvedValue({ success: true });
    render(<CameraSettings />, { wrapper: StationPage });

    fireEvent.click(screen.getByRole('button', { name: /Apply Settings/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Camera settings applied'
    );
    const expected = new Date().toLocaleDateString();
    expect(screen.getByText(/Last applied:/)).toHaveTextContent(expected);
    expect(screen.getByTestId('camera-settings-status')).toHaveTextContent(
      'Applied to the camera, and saved for future sessions'
    );
    expect(screen.queryByText('Not applied yet')).not.toBeInTheDocument();
  });

  it('says the settings are saved when they were loaded from the station', async () => {
    mockGetSettings.mockResolvedValue({
      exposure_time: 12000,
      gain: 120,
      gamma: 1.2,
      source: 'saved',
    });
    render(<CameraSettings />, { wrapper: StationPage });

    expect(
      await screen.findByText('Saved for future sessions')
    ).toBeInTheDocument();
    expect(screen.getAllByDisplayValue('12000').length).toBeGreaterThan(0);
    // The source is not part of the settings sent to the camera.
    mockConfigure.mockResolvedValue({ success: true });
    fireEvent.click(screen.getByRole('button', { name: /Apply Settings/i }));
    await screen.findByRole('status');
    expect(mockConfigure.mock.calls[0][0]).not.toHaveProperty('source');
  });

  it('says when the camera took the settings but they could not be saved, with the code', async () => {
    mockConfigure.mockResolvedValue({
      success: true,
      saved: false,
      saveError: {
        code: 'CAM-SAVE-02',
        message: 'No permission to write the settings file: EPERM',
      },
    });
    render(<CameraSettings />, { wrapper: StationPage });

    fireEvent.click(screen.getByRole('button', { name: /Apply Settings/i }));

    const alert = await screen.findByText(
      'Applied to the camera, but not saved for future sessions.'
    );
    expect(alert.closest('[role="alert"]')).toHaveTextContent('CAM-SAVE-02');
    expect(alert.closest('[role="alert"]')).toHaveTextContent(
      'No permission to write the settings file'
    );
    expect(screen.getByTestId('camera-settings-status')).toHaveTextContent(
      'Applied to the camera, but not saved for future sessions'
    );
    expect(screen.queryByText(/applied and saved/)).not.toBeInTheDocument();
  });

  it('still says the settings were not saved after leaving the page and coming back', async () => {
    mockGetSettings.mockResolvedValue({
      exposure_time: 60000,
      gain: 100,
      gamma: 1,
      source: 'applied-unsaved',
      saveError: { code: 'CAM-SAVE-01', message: 'Settings out of range' },
    });
    render(<CameraSettings />, { wrapper: StationPage });

    const notice = await screen.findByText(
      'Applied to the camera, but not saved for future sessions.'
    );
    expect(notice.closest('[role="alert"]')).toHaveTextContent('CAM-SAVE-01');
    expect(screen.getByTestId('camera-settings-status')).toHaveTextContent(
      'Applied to the camera, but not saved for future sessions'
    );
    // The form marks the value that couldn't be kept as well.
    expect(
      screen.getByText('Exposure must be between 100 and 50,000 µs.')
    ).toBeInTheDocument();
  });

  it('disables Apply until the camera answers', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mockConfigure.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<CameraSettings />, { wrapper: StationPage });

    fireEvent.click(screen.getByRole('button', { name: /Apply Settings/i }));
    const applying = await screen.findByRole('button', { name: 'Applying…' });
    expect(applying).toBeDisabled();
    fireEvent.click(applying);
    expect(mockConfigure).toHaveBeenCalledTimes(1);

    answer({ success: true, saved: true });
    expect(
      await screen.findByRole('button', { name: /Apply Settings/i })
    ).toBeEnabled();
  });

  it('lists every save error code on the page', () => {
    render(<CameraSettings />, { wrapper: StationPage });
    for (const code of [
      'CAM-SAVE-01',
      'CAM-SAVE-02',
      'CAM-SAVE-03',
      'CAM-SAVE-04',
      'CAM-SAVE-99',
    ]) {
      expect(screen.getByText(code)).toBeInTheDocument();
    }
  });

  it('does not say "Not applied yet" for settings saved on the station', async () => {
    mockGetSettings.mockResolvedValue({
      exposure_time: 12000,
      gain: 120,
      gamma: 1.2,
      source: 'saved',
    });
    render(<CameraSettings />, { wrapper: StationPage });

    await screen.findByText('Saved for future sessions');
    expect(screen.queryByText('Not applied yet')).not.toBeInTheDocument();
  });

  it('says the defaults are not saved yet when nothing was ever applied', async () => {
    mockGetSettings.mockResolvedValue(null);
    render(<CameraSettings />, { wrapper: StationPage });

    expect(
      await screen.findByText('Defaults (not saved yet)')
    ).toBeInTheDocument();
  });

  describe('when the saved settings file cannot be read (#532)', () => {
    const LOAD_ERROR = { loadError: 'Unexpected token o in JSON' };

    it('shows the reason and Retry instead of a defaults form to apply', async () => {
      mockGetSettings.mockResolvedValue(LOAD_ERROR);
      render(<CameraSettings />, { wrapper: StationPage });

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "Couldn't read this station's saved camera settings: Unexpected token o in JSON"
      );
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /Apply Settings/i })
      ).not.toBeInTheDocument();
      // The status under the form is hidden with it.
      expect(screen.getByText('Defaults (not saved yet)')).not.toBeVisible();
    });

    it('loads the settings on Retry once the file is fixed', async () => {
      mockGetSettings.mockResolvedValueOnce(LOAD_ERROR).mockResolvedValueOnce({
        exposure_time: 12000,
        gain: 120,
        gamma: 1.2,
        source: 'saved',
      });
      render(<CameraSettings />, { wrapper: StationPage });

      fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));

      expect(
        await screen.findByText('Saved for future sessions')
      ).toBeInTheDocument();
      expect(screen.getAllByDisplayValue('12000').length).toBeGreaterThan(0);
      expect(mockGetSettings).toHaveBeenCalledTimes(2);
    });

    it('offers to start from the defaults, saying the old file is kept', async () => {
      mockGetSettings.mockResolvedValue(LOAD_ERROR);
      render(<CameraSettings />, { wrapper: StationPage });

      expect(
        await screen.findByText(/a copy of the current file is kept/i)
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: 'Start from defaults' })
      );

      expect(
        screen.getByRole('button', { name: /Apply Settings/i })
      ).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getAllByDisplayValue('10000').length).toBeGreaterThan(0);
    });
  });

  it('shows the error and keeps "Changes not applied yet" when the camera rejects the settings', async () => {
    mockConfigure.mockResolvedValue({
      success: false,
      error: 'Camera not connected',
    });
    render(<CameraSettings />, { wrapper: StationPage });
    // Exposure, gain, gamma: the third number box is gamma.
    fireEvent.change(screen.getAllByRole('spinbutton')[2], {
      target: { value: '1.2' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Apply Settings/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Camera not connected'
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByText('Changes not applied yet')).toBeInTheDocument();
    expect(screen.getByText('Not applied yet')).toBeInTheDocument();
  });
});
