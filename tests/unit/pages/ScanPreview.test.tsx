/**
 * Unit tests for ScanPreview page — delete flow
 * (add-cylinderscan-delete-upload-integrity, tasks.md 2.9/2.10).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ScanPreview } from '../../../src/renderer/ScanPreview';
import { SCAN_IN_BLOOM_DELETE_MESSAGE } from '../../../src/utils/scan-in-bloom';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const baseScan = {
  id: 'scan-1',
  plant_id: 'PLANT-001',
  accession_name: 'Col-0',
  capture_date: '2026-02-17T10:30:00.000Z',
  experiment: { id: 'exp-1', name: 'Exp 1', species: 'Arabidopsis' },
  phenotyper: { id: 'phen-1', name: 'Jane' },
  wave_number: 1,
  plant_age_days: 14,
  exposure_time: 10000,
  gain: 100,
  gamma: 1,
  brightness: 0,
  contrast: 0,
  seconds_per_rot: 7,
  scanner_name: 'TestScanner',
  images: [{ id: 'img-1', frame_number: 1, path: 'a.png', status: 'pending' }],
};

let mockGet: ReturnType<typeof vi.fn>;
let mockDelete: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockNavigate.mockReset();
  mockGet = vi.fn().mockResolvedValue({ success: true, data: baseScan });
  mockDelete = vi.fn().mockResolvedValue({ success: true, data: {} });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const win = global.window as any;
  win.electron = {
    ...win.electron,
    database: {
      ...win.electron.database,
      scans: {
        get: mockGet,
        upload: vi.fn().mockResolvedValue({ success: true, data: {} }),
        delete: mockDelete,
      },
    },
    config: {
      ...win.electron.config,
      get: vi.fn().mockResolvedValue({ config: { scans_dir: '/scans' } }),
    },
  };
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/scan/scan-1']}>
      <Routes>
        <Route path="/scan/:scanId" element={<ScanPreview />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('ScanPreview delete flow', () => {
  it('disables Delete for a scan that is already in Bloom, and says why (#555)', async () => {
    mockGet.mockResolvedValue({
      success: true,
      data: {
        ...baseScan,
        images: [
          { id: 'img-1', frame_number: 1, path: 'a.png', status: 'uploaded' },
        ],
      },
    });
    renderPage();
    const del = await screen.findByRole('button', { name: 'Delete' });

    expect(del).toBeDisabled();
    expect(del).toHaveAttribute('title', SCAN_IN_BLOOM_DELETE_MESSAGE);
  });

  it('keeps Delete enabled for a scan whose frames are only pending or failed (#555)', async () => {
    mockGet.mockResolvedValue({
      success: true,
      data: {
        ...baseScan,
        images: [
          { id: 'img-1', frame_number: 1, path: 'a.png', status: 'failed' },
          { id: 'img-2', frame_number: 2, path: 'b.png', status: 'pending' },
        ],
      },
    });
    renderPage();
    const del = await screen.findByRole('button', { name: 'Delete' });

    expect(del).not.toBeDisabled();
    expect(del).toHaveAttribute('title', 'Delete scan');
  });

  it('has a delete button in the toolbar', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'PLANT-001' });

    expect(screen.getByTitle('Delete scan')).toBeInTheDocument();
  });

  it('opens the confirmation modal when the delete button is clicked', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'PLANT-001' });

    fireEvent.click(screen.getByTitle('Delete scan'));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('calls scans.delete and navigates back to browse-scans when confirmed', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'PLANT-001' });

    fireEvent.click(screen.getByTitle('Delete scan'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^delete$/i }));

    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('scan-1'));
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/browse-scans')
    );
  });

  it('does not delete when Cancel is clicked', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'PLANT-001' });

    fireEvent.click(screen.getByTitle('Delete scan'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockDelete).not.toHaveBeenCalled();
  });
});

describe('ScanPreview color palette', () => {
  it('uses lime on the "Back to Scans" link and the Upload button, not blue', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'PLANT-001' });

    const backLink = screen.getByText('← Back to Scans');
    expect(backLink.className).toContain('text-lime-700');
    expect(backLink.className).toContain('hover:text-lime-800');
    expect(backLink.className).not.toMatch(/text-blue-600|hover:text-blue-800/);

    const uploadButton = screen.getByTitle('Upload to Bloom');
    expect(uploadButton.className).toContain('bg-lime-700');
    expect(uploadButton.className).toContain('hover:bg-lime-800');
    expect(uploadButton.className).not.toMatch(/bg-blue-600|hover:bg-blue-700/);
  });

  it('leaves the red Delete button unchanged (regression guard)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'PLANT-001' });

    const deleteButton = screen.getByTitle('Delete scan');
    expect(deleteButton.className).toContain('bg-red-600');
  });
});

describe('Scan Preview with Bloom off', () => {
  it('shows Delete but no upload button or status', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = global.window as any;
    win.electron.config.get = vi.fn().mockResolvedValue({
      config: { scans_dir: '/scans', bloom_not_connected: true },
    });
    renderPage();

    expect(
      await screen.findByRole('button', { name: /Delete/i })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: /^Upload$/ })
      ).not.toBeInTheDocument()
    );
    expect(screen.queryByTitle('Upload to Bloom')).not.toBeInTheDocument();
  });
});
