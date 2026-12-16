/**
 * Unit tests for BrowseScans page — delete flow
 * (add-cylinderscan-delete-upload-integrity, tasks.md 2.3/2.5/2.7).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { BrowseScans } from '../../../src/renderer/BrowseScans';
import { SCAN_IN_BLOOM_DELETE_MESSAGE } from '../../../src/utils/scan-in-bloom';

const baseScan = {
  id: 'scan-1',
  plant_id: 'PLANT-001',
  accession_name: 'Col-0',
  capture_date: '2026-02-17T10:30:00.000Z',
  experiment: { id: 'exp-1', name: 'Exp 1', species: 'Arabidopsis' },
  phenotyper: { id: 'phen-1', name: 'Jane' },
  wave_number: 1,
  plant_age_days: 14,
  images: [
    { id: 'img-1', status: 'pending', path: 'frame_000.jpg', frame_number: 0 },
  ],
  scanner_name: 'Cam-A',
  exposure_time: 50000,
  gain: 4,
  brightness: 0.5,
  contrast: 1.0,
  gamma: 1.0,
  seconds_per_rot: 7.0,
};

function makeListResponse(scans: unknown[]) {
  return {
    success: true,
    data: { scans, total: scans.length, page: 1, pageSize: 25 },
  };
}

let mockList: ReturnType<typeof vi.fn>;
let mockDelete: ReturnType<typeof vi.fn>;
let mockUpload: ReturnType<typeof vi.fn>;
let mockUploadBatch: ReturnType<typeof vi.fn>;
let mockExperimentsList: ReturnType<typeof vi.fn>;
let mockConfigGet: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockList = vi.fn().mockResolvedValue(makeListResponse([baseScan]));
  mockDelete = vi.fn().mockResolvedValue({ success: true, data: {} });
  mockUpload = vi.fn().mockResolvedValue({ success: true, data: {} });
  mockUploadBatch = vi.fn().mockResolvedValue({ success: true, data: {} });
  mockExperimentsList = vi.fn().mockResolvedValue({ success: true, data: [] });
  mockConfigGet = vi
    .fn()
    .mockResolvedValue({ config: { scans_dir: '/scans' } });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const win = global.window as any;
  win.electron = {
    ...win.electron,
    config: {
      ...win.electron?.config,
      get: mockConfigGet,
    },
    database: {
      ...win.electron.database,
      scans: {
        list: mockList,
        delete: mockDelete,
        upload: mockUpload,
        uploadBatch: mockUploadBatch,
        // The Upload all bar (#449); covered in UploadAllBar.test.tsx.
        pendingUploads: vi.fn().mockResolvedValue({
          success: true,
          data: { count: 0 },
        }),
        uploadAll: vi.fn(),
        stopUploadAll: vi.fn(),
        onUploadAllProgress: vi.fn(() => () => undefined),
        onUploadAllDone: vi.fn(() => () => undefined),
        uploadAllStatus: vi.fn().mockResolvedValue({
          success: true,
          data: { running: false, progress: null, last: null },
        }),
        dismissUploadAllResult: vi.fn(),
      },
      experiments: {
        list: mockExperimentsList,
      },
    },
  };
});

function renderPage(url = '/browse-scans') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <BrowseScans />
    </MemoryRouter>
  );
}

describe('BrowseScans delete flow', () => {
  it('labels View, Upload and Delete straight away on hover', async () => {
    renderPage();
    for (const name of ['View scan', 'Upload to Bloom', 'Delete scan']) {
      const button = await screen.findByRole('button', { name });
      const label = button.parentElement?.querySelector('[role="tooltip"]');
      expect(label).toHaveTextContent(name);
      expect(label?.className).toContain('group-hover:opacity-100');
      expect(button).not.toHaveAttribute('title');
    }
  });

  it('disables Delete for a scan that is already in Bloom, and says why (#555)', async () => {
    mockList.mockResolvedValue(
      makeListResponse([
        {
          ...baseScan,
          images: [
            { id: 'img-1', status: 'uploaded', path: 'a.jpg', frame_number: 0 },
            { id: 'img-2', status: 'pending', path: 'b.jpg', frame_number: 1 },
          ],
        },
      ])
    );
    renderPage();
    const del = await screen.findByRole('button', { name: 'Delete scan' });

    expect(del).toBeDisabled();
    const label = del.parentElement?.querySelector('[role="tooltip"]');
    expect(label).toHaveTextContent(SCAN_IN_BLOOM_DELETE_MESSAGE);
    // Delete sits in the last column of a table that hides overflow, so the long
    // label lines up with the button's right edge instead of centring on it.
    expect(label?.className).toContain('right-0');
    expect(label?.className).not.toContain('-translate-x-1/2');
  });

  it('keeps Delete enabled for a scan whose frames are only pending or failed (#555)', async () => {
    mockList.mockResolvedValue(
      makeListResponse([
        {
          ...baseScan,
          images: [
            { id: 'img-1', status: 'failed', path: 'a.jpg', frame_number: 0 },
            { id: 'img-2', status: 'pending', path: 'b.jpg', frame_number: 1 },
          ],
        },
      ])
    );
    renderPage();
    const del = await screen.findByRole('button', { name: 'Delete scan' });

    expect(del).not.toBeDisabled();
    const label = del.parentElement?.querySelector('[role="tooltip"]');
    expect(label).toHaveTextContent('Delete scan');
    expect(label?.className).toContain('-translate-x-1/2');
  });

  it('sets the Delete button apart from View and Upload, behind a divider', async () => {
    renderPage();
    const del = await screen.findByRole('button', { name: 'Delete scan' });

    expect(del.className).toContain('ml-4');
    expect(del.className).toContain('border-l');
    expect(del.closest('td')?.className).toContain('gap-3');
  });

  it('starts filtered to the experiment in ?experiment=, as linked from Accessions', async () => {
    renderPage('/browse-scans?experiment=exp-7');
    await waitFor(() =>
      expect(mockList).toHaveBeenCalledWith(
        expect.objectContaining({ experimentId: 'exp-7' })
      )
    );
  });

  it('opens a confirmation modal instead of window.confirm when Delete is clicked', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    fireEvent.click(screen.getByRole('button', { name: 'Delete scan' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Delete this scan\?/)).toBeInTheDocument();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('calls scans.delete and refreshes the table when confirmed', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    fireEvent.click(screen.getByRole('button', { name: 'Delete scan' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));

    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('scan-1'));
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  });

  it('does not delete when Cancel is clicked in the modal', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    fireEvent.click(screen.getByRole('button', { name: 'Delete scan' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('shows a success message after a successful delete', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    fireEvent.click(screen.getByRole('button', { name: 'Delete scan' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));

    await screen.findByText('Scan deleted successfully');
  });

  it('disables the Delete button while that scan is uploading', async () => {
    let resolveUpload: (value: unknown) => void = () => {};
    mockUpload.mockReturnValue(
      new Promise((resolve) => {
        resolveUpload = resolve;
      })
    );

    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    fireEvent.click(screen.getByRole('button', { name: 'Upload to Bloom' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Delete scan' })).toBeDisabled()
    );

    resolveUpload({ success: true, data: {} });
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Delete scan' })
      ).not.toBeDisabled()
    );
  });
});

describe('BrowseScans baseline rendering', () => {
  it('renders the table with the documented columns', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    const headerTexts = Array.from(document.querySelectorAll('thead th')).map(
      (th) => th.textContent?.trim()
    );

    [
      'Plant ID',
      'Accession',
      'Capture Date',
      'Experiment',
      'Phenotyper',
      'Wave',
      'Age (days)',
      'Images',
      'Upload Status',
      'Actions',
    ].forEach((header) => {
      expect(headerTexts).toContain(header);
    });
  });

  it('shows an empty-state message when there are no scans', async () => {
    mockList.mockResolvedValue(makeListResponse([]));
    renderPage();

    await waitFor(() => expect(mockList).toHaveBeenCalled());
    expect(await screen.findByText('No scans found')).toBeInTheDocument();
  });

  it('shows the total count summary', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());

    expect(await screen.findByText(/Showing 1 of 1 scans/)).toBeInTheDocument();
  });
});

describe('BrowseScans color palette', () => {
  it('uses focus:ring-lime-500 on the filter inputs, not blue', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    const experimentFilter = document.getElementById('experiment-filter');
    const dateFrom = document.getElementById('date-from');
    const dateTo = document.getElementById('date-to');

    [experimentFilter, dateFrom, dateTo].forEach((el) => {
      expect(el?.className).toContain('focus:ring-lime-500');
      expect(el?.className).not.toContain('focus:ring-blue-500');
    });
  });

  it('uses lime on the Plant ID link and the view icon, not blue', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());

    const plantLink = await screen.findByText('PLANT-001');
    expect(plantLink.className).toContain('text-lime-700');
    expect(plantLink.className).not.toContain('text-blue-600');

    const viewIcon = screen.getByRole('button', { name: 'View scan' });
    expect(viewIcon.className).toContain('text-lime-700');
    expect(viewIcon.className).not.toContain('text-blue-600');
  });

  it('uses lime on the batch "Upload Selected" button, not blue', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    // Select the row to reveal the batch action bar
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[1]); // index 0 is "select all"

    const uploadSelectedButton = await screen.findByText(/Upload Selected/);
    expect(uploadSelectedButton.className).toContain('bg-lime-700');
    expect(uploadSelectedButton.className).not.toContain('bg-blue-600');
  });

  it('leaves gray row chrome and upload-status colors unchanged (regression guard)', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    const row = screen.getByText('PLANT-001').closest('tr');
    expect(row?.className).toContain('hover:bg-gray-50');

    const tbody = document.querySelector('tbody');
    expect(tbody?.className).toContain('divide-gray-100');
  });
});

describe('thumbnail column', () => {
  // Every row counts as on screen here; LazyThumbnail.test.tsx covers rows that aren't.
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private callback: IntersectionObserverCallback) {}
        observe(target: Element) {
          this.callback(
            [{ isIntersecting: true, target } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          );
        }
        disconnect() {}
        unobserve() {}
        takeRecords() {
          return [];
        }
      }
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders a lazy-loaded thumbnail sourced from the lowest-frame_number image', async () => {
    mockList.mockResolvedValue(
      makeListResponse([
        {
          ...baseScan,
          images: [
            {
              id: 'img-2',
              status: 'uploaded',
              path: 'frame_001.jpg',
              frame_number: 1,
            },
            {
              id: 'img-1',
              status: 'uploaded',
              path: 'frame_000.jpg',
              frame_number: 0,
            },
          ],
        },
      ])
    );

    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    const thumbnail = await screen.findByAltText(/thumbnail/i);
    expect(thumbnail).toHaveAttribute('loading', 'lazy');
    expect(thumbnail.getAttribute('src')).toContain('frame_000.jpg');
    expect(thumbnail.getAttribute('src')).not.toContain('frame_001.jpg');
  });

  it('renders a placeholder for a scan with zero images', async () => {
    mockList.mockResolvedValue(makeListResponse([{ ...baseScan, images: [] }]));

    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    expect(screen.queryByAltText(/thumbnail/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('thumbnail-placeholder')).toBeInTheDocument();
  });

  it('falls back to the placeholder when the image fails to load', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    const thumbnail = await screen.findByAltText(/thumbnail/i);
    fireEvent.error(thumbnail);

    await waitFor(() => {
      expect(screen.getByTestId('thumbnail-placeholder')).toBeInTheDocument();
    });
  });

  it('does not attempt (or blacklist) a thumbnail before scansDir config has loaded, even if the scan list resolves first', async () => {
    // Regression test: scansDir loads via a separate IPC call from the scan
    // list. If scans.list() resolves first, an <img> built without the
    // scans_dir prefix would 404 and permanently blacklist the row via
    // thumbnailErrors. Simulate that ordering by holding config.get() open
    // until after the scan list has rendered.
    let resolveConfig: (value: {
      config: { scans_dir: string };
    }) => void = () => {};
    mockConfigGet.mockReturnValue(
      new Promise((resolve) => {
        resolveConfig = resolve;
      })
    );

    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    // Before config resolves, no <img> should have been attempted (which
    // would risk a premature onError blacklisting this row).
    expect(screen.queryByAltText(/thumbnail/i)).not.toBeInTheDocument();

    resolveConfig!({ config: { scans_dir: '/scans' } });

    const thumbnail = await screen.findByAltText(/thumbnail/i);
    expect(decodeURIComponent(thumbnail.getAttribute('src') || '')).toContain(
      '/scans/'
    );
  });
});

describe('upload-status column (getUploadStatus, refactored onto countUploadStatuses)', () => {
  it('shows red "N failed" when any image failed, regardless of other statuses', async () => {
    mockList.mockResolvedValue(
      makeListResponse([
        {
          ...baseScan,
          images: [
            { id: 'img-1', status: 'uploaded', path: 'a.jpg', frame_number: 0 },
            { id: 'img-2', status: 'failed', path: 'b.jpg', frame_number: 1 },
          ],
        },
      ])
    );
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());

    const statusCell = await screen.findByText(/1 failed/);
    expect(statusCell.className).toContain('text-red-600');
  });

  it('shows yellow "X/Y uploaded" when some images are pending and none failed', async () => {
    mockList.mockResolvedValue(
      makeListResponse([
        {
          ...baseScan,
          images: [
            { id: 'img-1', status: 'uploaded', path: 'a.jpg', frame_number: 0 },
            { id: 'img-2', status: 'pending', path: 'b.jpg', frame_number: 1 },
          ],
        },
      ])
    );
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());

    const statusCell = await screen.findByText('1/2 uploaded');
    expect(statusCell.className).toContain('text-yellow-600');
  });

  it('shows green "All uploaded" when every image is uploaded', async () => {
    mockList.mockResolvedValue(
      makeListResponse([
        {
          ...baseScan,
          images: [
            { id: 'img-1', status: 'uploaded', path: 'a.jpg', frame_number: 0 },
            { id: 'img-2', status: 'uploaded', path: 'b.jpg', frame_number: 1 },
          ],
        },
      ])
    );
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());

    const statusCell = await screen.findByText('All uploaded');
    expect(statusCell.className).toContain('text-green-600');
  });
});

describe('camera-settings column', () => {
  it('renders a compact summary including scanner name, exposure, and gain', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    expect(screen.getByText(/Cam-A/)).toBeInTheDocument();
    expect(screen.getByText(/Exp 50000μs/)).toBeInTheDocument();
    expect(screen.getByText(/Gain 4/)).toBeInTheDocument();
  });

  it('includes the full field set at unrounded precision in the title tooltip', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    const summaryCell = screen.getByText(/Cam-A/).closest('[title]');
    expect(summaryCell).not.toBeNull();
    const title = summaryCell!.getAttribute('title')!;

    expect(title).toContain('Cam-A');
    expect(title).toContain('50000μs');
    expect(title).toContain('Gain: 4');
    expect(title).toContain('Gamma: 1');
    expect(title).toContain('Seconds/Rotation: 7');
  });

  it('omits Brightness/Contrast from the tooltip (hardcoded, hardware-unsupported identity defaults with no informational value)', async () => {
    renderPage();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await screen.findByText('PLANT-001');

    const summaryCell = screen.getByText(/Cam-A/).closest('[title]');
    const title = summaryCell!.getAttribute('title')!;

    expect(title).not.toContain('Brightness');
    expect(title).not.toContain('Contrast');
  });
});

describe('thumbnail column, rows off screen', () => {
  // An observer that never reports a row on screen, like rows below the fold.
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
        unobserve() {}
        takeRecords() {
          return [];
        }
      }
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows a placeholder and requests no image until the row comes near the screen', async () => {
    mockList.mockResolvedValue(
      makeListResponse([
        {
          ...baseScan,
          images: [
            {
              id: 'img-1',
              status: 'uploaded',
              path: 'frame_000.jpg',
              frame_number: 0,
            },
          ],
        },
      ])
    );

    renderPage();
    await screen.findByText('PLANT-001');

    expect(await screen.findByTestId('thumbnail-loading')).toBeInTheDocument();
    expect(screen.queryByAltText(/thumbnail/i)).not.toBeInTheDocument();
  });
});

describe('BrowseScans experiment filter', () => {
  it('can be searched by name, filters the table, and All Experiments clears it (#471)', async () => {
    mockExperimentsList.mockResolvedValue({
      success: true,
      data: [
        { id: 'kcs', name: 'KCS-drought-2026', species: 'Soybean' },
        {
          id: 'weep',
          name: 'weep6-MBZ-Interaction-EXP1',
          species: 'Arabidopsis',
        },
      ],
    });
    renderPage();
    await screen.findByText('PLANT-001');
    const filter = screen.getByRole('combobox', { name: 'Experiment' });

    fireEvent.focus(filter);
    fireEvent.change(filter, { target: { value: 'mbz' } });
    // Only the experiment list's options (the page size is a select too).
    expect(
      within(screen.getByRole('listbox'))
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['All Experiments', 'Arabidopsis - weep6-MBZ-Interaction-EXP1']);
    fireEvent.mouseDown(screen.getByRole('option', { name: /weep6/ }));
    await waitFor(() =>
      expect(mockList).toHaveBeenLastCalledWith(
        expect.objectContaining({ experimentId: 'weep', page: 1 })
      )
    );

    fireEvent.focus(filter);
    fireEvent.mouseDown(
      screen.getByRole('option', { name: 'All Experiments' })
    );
    await waitFor(() =>
      expect(mockList.mock.lastCall[0]).not.toHaveProperty('experimentId')
    );
  });
});

describe('Browse Scans with Bloom off', () => {
  it('shows no upload controls, but still allows selection', async () => {
    mockConfigGet.mockResolvedValue({
      config: { scans_dir: '/scans', bloom_not_connected: true },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = global.window as any;
    win.electron.database.scans.pendingUploads = vi
      .fn()
      .mockResolvedValue({ success: true, data: { count: 2 } });
    renderPage();

    await waitFor(() => expect(mockList).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: /Upload to Bloom/i })
      ).not.toBeInTheDocument()
    );
    expect(screen.queryByTestId('upload-all-bar')).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    expect(
      screen.getByRole('button', { name: /Clear Selection/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Upload Selected/i })
    ).not.toBeInTheDocument();
  });
});
