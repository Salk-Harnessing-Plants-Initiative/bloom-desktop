import { useEffect, useRef, useState, useCallback } from 'react';
import { ExperimentSearchSelect } from '../components/ExperimentSearchSelect';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type {
  ScanWithImageSummary,
  PaginatedScansResponse,
  PaginatedScanFilters,
  ExperimentWithRelations,
} from '../types/database';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { HoverLabel } from './components/HoverLabel';
import { LazyThumbnail } from './components/LazyThumbnail';
import { UploadAllBar } from './components/UploadAllBar';
import { countUploadStatuses } from '../utils/upload-status';
import {
  isScanInBloom,
  SCAN_IN_BLOOM_DELETE_MESSAGE,
} from '../utils/scan-in-bloom';
import { pathToFileUrl } from '../utils/file-url';
import { isAbsolutePath } from '../utils/scan-path';
import { useBloomConnected } from './hooks/useBloomConnected';

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

export function BrowseScans() {
  const bloomOn = useBloomConnected();
  const navigate = useNavigate();

  // Data state
  const [scans, setScans] = useState<ScanWithImageSummary[]>([]);
  const [experiments, setExperiments] = useState<ExperimentWithRelations[]>([]);
  const [total, setTotal] = useState(0);

  // Pagination state
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Filter state; "?experiment=<id>" starts it on one experiment (linked from the
  // Accessions page).
  const [searchParams] = useSearchParams();
  const [experimentId, setExperimentId] = useState<string>(
    () => searchParams.get('experiment') ?? ''
  );
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  // UI state
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteInProgress, setDeleteInProgress] = useState<string | null>(null);
  const [uploadInProgress, setUploadInProgress] = useState<string | null>(null);
  const [scanPendingDelete, setScanPendingDelete] =
    useState<ScanWithImageSummary | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  // Upload all is running: single and selected uploads wait, so no scan is sent twice at once.
  const [uploadAllRunning, setUploadAllRunning] = useState(false);
  const [selectedScanIds, setSelectedScanIds] = useState<Set<string>>(
    new Set()
  );
  const [batchUploadInProgress, setBatchUploadInProgress] = useState(false);

  // Thumbnail resolution state — mirrors ScanPreview.tsx's existing pattern
  const [scansDir, setScansDir] = useState('');
  // Scans can load (via fetchScans, a separate IPC round-trip) before this
  // config load resolves; gating thumbnail rendering on this flag avoids
  // building a URL against an empty scansDir and permanently blacklisting
  // the row in thumbnailErrors for what would only be a transient ordering
  // issue, not a genuinely missing image.
  const [configLoaded, setConfigLoaded] = useState(false);
  const [thumbnailErrors, setThumbnailErrors] = useState<Set<string>>(
    new Set()
  );

  useEffect(() => {
    const loadConfig = async () => {
      try {
        const { config } = await window.electron.config.get();
        if (config.scans_dir) {
          setScansDir(config.scans_dir);
        }
      } catch (err) {
        console.error('Failed to load machine config:', err);
      } finally {
        setConfigLoaded(true);
      }
    };
    loadConfig();
  }, []);

  const totalPages = Math.ceil(total / pageSize);

  // Only the newest reload counts: a slower one, e.g. from before the filters changed
  // during Upload all, must not replace the table.
  const latestFetch = useRef(0);

  // `quiet` refreshes the rows in place, without "Loading scans…" (e.g. during Upload all).
  const fetchScans = useCallback(
    async (options?: { quiet?: boolean }) => {
      const quiet = options?.quiet === true;
      const thisFetch = ++latestFetch.current;
      try {
        if (!quiet) setIsLoading(true);
        setError(null);

        const filters: PaginatedScanFilters = {
          page,
          pageSize,
        };

        if (experimentId) {
          filters.experimentId = experimentId;
        }
        if (dateFrom) {
          filters.dateFrom = dateFrom;
        }
        if (dateTo) {
          filters.dateTo = dateTo;
        }

        const result = await window.electron.database.scans.list(filters);
        if (thisFetch !== latestFetch.current) return;

        if (!result.success) {
          setError(result.error || 'Failed to load scans');
          return;
        }

        const data = result.data as PaginatedScansResponse;
        setScans(data.scans);
        setTotal(data.total);
      } catch (err) {
        console.error('Error fetching scans:', err);
        if (thisFetch === latestFetch.current) {
          setError('An unexpected error occurred while loading scans');
        }
      } finally {
        if (thisFetch === latestFetch.current) setIsLoading(false);
      }
    },
    [page, pageSize, experimentId, dateFrom, dateTo]
  );

  const fetchExperiments = useCallback(async () => {
    try {
      const result = await window.electron.database.experiments.list();
      if (result.success) {
        const data = result.data as ExperimentWithRelations[];
        // Sort by name
        const sorted = data.sort((a, b) => a.name.localeCompare(b.name));
        setExperiments(sorted);
      }
    } catch (err) {
      console.error('Error fetching experiments:', err);
    }
  }, []);

  useEffect(() => {
    fetchExperiments();
  }, [fetchExperiments]);

  useEffect(() => {
    fetchScans();
  }, [fetchScans]);

  useEffect(() => {
    if (!successMessage) return;
    const timer = setTimeout(() => setSuccessMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [successMessage]);

  const handleDelete = (scan: ScanWithImageSummary) => {
    setScanPendingDelete(scan);
  };

  const confirmDelete = async () => {
    if (!scanPendingDelete) return;
    const scanId = scanPendingDelete.id;
    setScanPendingDelete(null);

    setDeleteInProgress(scanId);
    try {
      const result = await window.electron.database.scans.delete(scanId);
      if (result.success) {
        setSuccessMessage('Scan deleted successfully');
        // Refresh the list
        fetchScans();
      } else {
        setError(result.error || 'Failed to delete scan');
      }
    } catch (err) {
      console.error('Error deleting scan:', err);
      setError('An unexpected error occurred while deleting scan');
    } finally {
      setDeleteInProgress(null);
    }
  };

  const handleUpload = async (scanId: string) => {
    setUploadInProgress(scanId);
    try {
      const result = await window.electron.database.scans.upload(scanId);
      if (result.success) {
        // Refresh the list to show updated status
        fetchScans();
      } else {
        setError(result.error || 'Failed to upload scan');
        // Some frames may have changed status even though the scan failed
        fetchScans();
      }
    } catch (err) {
      console.error('Error uploading scan:', err);
      setError('An unexpected error occurred while uploading scan');
    } finally {
      setUploadInProgress(null);
    }
  };

  const handleSelectScan = (scanId: string, checked: boolean) => {
    setSelectedScanIds((prev) => {
      const newSet = new Set(prev);
      if (checked) {
        newSet.add(scanId);
      } else {
        newSet.delete(scanId);
      }
      return newSet;
    });
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      // Select all scans that can be uploaded (not already fully uploaded)
      const uploadableIds = scans
        .filter((scan) => {
          const status = getUploadStatus(scan.images);
          return status.text !== 'All uploaded' && status.text !== 'No images';
        })
        .map((scan) => scan.id);
      setSelectedScanIds(new Set(uploadableIds));
    } else {
      setSelectedScanIds(new Set());
    }
  };

  const handleBatchUpload = async () => {
    if (selectedScanIds.size === 0 || batchUploadInProgress) return;

    setBatchUploadInProgress(true);
    try {
      const scanIds = Array.from(selectedScanIds);
      const result = await window.electron.database.scans.uploadBatch(scanIds);
      if (result.success) {
        // Clear selection and refresh
        setSelectedScanIds(new Set());
        fetchScans();
      } else {
        setError(result.error || 'Batch upload failed');
        // The scans that did upload should show it
        fetchScans();
      }
    } catch (err) {
      console.error('Error during batch upload:', err);
      setError('An unexpected error occurred during batch upload');
    } finally {
      setBatchUploadInProgress(false);
    }
  };

  const handleClearFilters = () => {
    setExperimentId('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const formatDate = (date: Date | string) => {
    const d = typeof date === 'string' ? new Date(date) : date;
    return d.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  // First image = lowest frame_number, matching ScanPreview.tsx's existing
  // `.sort((a, b) => a.frame_number - b.frame_number)[0]` pattern.
  const getFirstImageUrl = (
    images: { path: string; frame_number: number }[]
  ): string | null => {
    if (images.length === 0) return null;
    const first = images.reduce((min, img) =>
      img.frame_number < min.frame_number ? img : min
    );
    const resolvedPath = isAbsolutePath(first.path)
      ? first.path
      : `${scansDir}/${first.path}`;
    return pathToFileUrl(resolvedPath);
  };

  const getCameraSettingsSummary = (scan: ScanWithImageSummary) => {
    // exposure_time is stored in microseconds (see camera-process.ts,
    // CameraSettingsForm.tsx's "Exposure Time (μs)" label) — not milliseconds.
    const compact = `${scan.scanner_name || '-'} · Exp ${scan.exposure_time}μs · Gain ${scan.gain}`;
    // Brightness/contrast are omitted here: they're hardcoded identity
    // defaults (always 0) written for metadata backward-compatibility only —
    // the acA2000-50gm hardware doesn't support them, so surfacing them would
    // read as real per-scan settings when they carry no information at all.
    const full = [
      `Scanner: ${scan.scanner_name || '-'}`,
      `Exposure: ${scan.exposure_time}μs`,
      `Gain: ${scan.gain}`,
      `Gamma: ${scan.gamma}`,
      `Seconds/Rotation: ${scan.seconds_per_rot}`,
    ].join(' · ');
    return { compact, full };
  };

  const getUploadStatus = (images: { id: string; status: string }[]) => {
    if (images.length === 0)
      return { text: 'No images', color: 'text-gray-400' };

    const { uploaded, failed, pending } = countUploadStatuses(images);

    if (failed > 0) {
      return { text: `${failed} failed`, color: 'text-red-600' };
    }
    if (pending > 0) {
      return {
        text: `${uploaded}/${images.length} uploaded`,
        color: 'text-yellow-600',
      };
    }
    if (uploaded === images.length) {
      return { text: 'All uploaded', color: 'text-green-600' };
    }
    return { text: `${uploaded}/${images.length}`, color: 'text-gray-600' };
  };

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-6">Browse Scans</h1>

      {/* Filters Section */}
      <div className="mb-6 p-4 bg-white border rounded-lg shadow-sm">
        <div className="flex flex-wrap gap-4 items-end">
          {/* Experiment Filter */}
          <div className="flex-1 min-w-[200px]">
            <label
              htmlFor="experiment-filter"
              className="block text-xs font-bold mb-1"
            >
              Experiment
            </label>
            <ExperimentSearchSelect
              id="experiment-filter"
              experiments={experiments.map((exp) => ({
                id: exp.id,
                label: `${exp.species} - ${exp.name}`,
              }))}
              value={experimentId}
              onChange={(id) => {
                setExperimentId(id);
                setPage(1);
              }}
              noneLabel="All Experiments"
            />
          </div>

          {/* Date From Filter */}
          <div className="min-w-[180px]">
            <label htmlFor="date-from" className="block text-xs font-bold mb-1">
              From Date
            </label>
            <input
              id="date-from"
              type="date"
              className="w-full p-2 rounded-md bg-white text-sm border border-gray-300 focus:outline-none focus:ring-2 focus:ring-lime-500"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
            />
          </div>

          {/* Date To Filter */}
          <div className="min-w-[180px]">
            <label htmlFor="date-to" className="block text-xs font-bold mb-1">
              To Date
            </label>
            <input
              id="date-to"
              type="date"
              className="w-full p-2 rounded-md bg-white text-sm border border-gray-300 focus:outline-none focus:ring-2 focus:ring-lime-500"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
            />
          </div>

          {/* Clear Filters Button */}
          <button
            type="button"
            onClick={handleClearFilters}
            className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded-md transition-colors"
          >
            Clear Filters
          </button>
        </div>
      </div>

      {/* Results Summary */}
      <div className="mb-4 flex justify-between items-center">
        <p className="text-sm text-gray-600">
          {isLoading
            ? 'Loading...'
            : `Showing ${scans.length} of ${total} scans`}
        </p>
        <div className="flex items-center gap-2">
          <label htmlFor="page-size" className="text-sm text-gray-600">
            Per page:
          </label>
          <select
            id="page-size"
            className="p-1 rounded-md bg-white text-sm border border-gray-300 focus:outline-none"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Error Display */}
      {error && (
        <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-lg">
          <p className="text-sm text-red-600">{error}</p>
        </div>
      )}

      {/* Success Message */}
      {successMessage && (
        <div className="mb-4 p-4 bg-green-50 border border-green-200 rounded-lg">
          <p className="text-sm text-green-700">{successMessage}</p>
        </div>
      )}

      {bloomOn && (
        <UploadAllBar
          filters={{ experimentId, dateFrom, dateTo }}
          refreshKey={scans}
          onFinished={() => fetchScans()}
          onProgress={() => fetchScans({ quiet: true })}
          onRunningChange={setUploadAllRunning}
          disabled={batchUploadInProgress || uploadInProgress !== null}
        />
      )}

      {/* Batch Actions */}
      {selectedScanIds.size > 0 && (
        <div className="mb-4 flex items-center gap-4">
          {bloomOn && (
            <button
              type="button"
              onClick={handleBatchUpload}
              disabled={batchUploadInProgress || uploadAllRunning}
              className="px-4 py-2 bg-lime-700 text-white rounded-md hover:bg-lime-800 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {batchUploadInProgress
                ? 'Uploading...'
                : `Upload Selected (${selectedScanIds.size})`}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSelectedScanIds(new Set())}
            className="px-4 py-2 border border-gray-300 rounded-md hover:bg-gray-50"
          >
            Clear Selection
          </button>
        </div>
      )}

      {/* Table */}
      <div className="bg-white border rounded-lg shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="h-96 flex items-center justify-center">
            <p className="text-sm text-gray-500">Loading scans...</p>
          </div>
        ) : scans.length === 0 ? (
          <div className="h-96 flex items-center justify-center">
            <p className="text-sm text-gray-500">No scans found</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="px-4 py-3 text-left font-medium text-gray-700 w-10">
                  <input
                    type="checkbox"
                    checked={
                      scans.length > 0 &&
                      scans.every(
                        (scan) =>
                          selectedScanIds.has(scan.id) ||
                          getUploadStatus(scan.images).text ===
                            'All uploaded' ||
                          getUploadStatus(scan.images).text === 'No images'
                      )
                    }
                    onChange={(e) => handleSelectAll(e.target.checked)}
                    className="w-4 h-4 rounded border-gray-300"
                    title="Select all"
                  />
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Preview
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Plant ID
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Accession
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Capture Date
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Experiment
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Phenotyper
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Wave
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Age (days)
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Images
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Upload Status
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Camera Settings
                </th>
                <th className="px-4 py-3 text-left font-medium text-gray-700">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {scans.map((scan) => {
                const uploadStatus = getUploadStatus(scan.images);
                const inBloom = isScanInBloom(scan.images);
                const canUpload =
                  uploadStatus.text !== 'All uploaded' &&
                  uploadStatus.text !== 'No images';
                return (
                  <tr key={scan.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedScanIds.has(scan.id)}
                        onChange={(e) =>
                          handleSelectScan(scan.id, e.target.checked)
                        }
                        disabled={!canUpload}
                        className="w-4 h-4 rounded border-gray-300 disabled:opacity-50"
                      />
                    </td>
                    <td className="px-4 py-3">
                      {(() => {
                        const thumbnailUrl = configLoaded
                          ? getFirstImageUrl(scan.images)
                          : null;
                        if (!thumbnailUrl || thumbnailErrors.has(scan.id)) {
                          return (
                            <div
                              data-testid="thumbnail-placeholder"
                              className="w-12 h-16 bg-gray-100 border border-gray-200 rounded flex items-center justify-center text-gray-400 text-xs"
                            >
                              N/A
                            </div>
                          );
                        }
                        return (
                          <LazyThumbnail
                            src={thumbnailUrl}
                            alt={`${scan.plant_id} thumbnail`}
                            onError={() =>
                              setThumbnailErrors((prev) =>
                                new Set(prev).add(scan.id)
                              )
                            }
                          />
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3 font-medium">
                      <Link
                        to={`/scan/${scan.id}`}
                        className="text-lime-700 hover:text-lime-800 hover:underline"
                      >
                        {scan.plant_id}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{scan.accession_name || '-'}</td>
                    <td className="px-4 py-3">
                      {formatDate(scan.capture_date)}
                    </td>
                    <td className="px-4 py-3">
                      {scan.experiment
                        ? `${scan.experiment.species} - ${scan.experiment.name}`
                        : '-'}
                    </td>
                    <td className="px-4 py-3">
                      {scan.phenotyper?.name || '-'}
                    </td>
                    <td className="px-4 py-3">{scan.wave_number}</td>
                    <td className="px-4 py-3">{scan.plant_age_days}</td>
                    <td className="px-4 py-3">{scan.images.length}</td>
                    <td className={`px-4 py-3 ${uploadStatus.color}`}>
                      {uploadStatus.text}
                    </td>
                    <td
                      className="px-4 py-3 text-gray-600"
                      title={getCameraSettingsSummary(scan).full}
                    >
                      {getCameraSettingsSummary(scan).compact}
                    </td>
                    <td className="px-4 py-3 flex items-center gap-3">
                      <HoverLabel label="View scan">
                        <button
                          type="button"
                          onClick={() => navigate(`/scan/${scan.id}`)}
                          className="text-lime-700 hover:text-lime-800"
                          aria-label="View scan"
                        >
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            fill="none"
                            viewBox="0 0 24 24"
                            strokeWidth={1.5}
                            stroke="currentColor"
                            className="w-5 h-5"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z"
                            />
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
                            />
                          </svg>
                        </button>
                      </HoverLabel>
                      {bloomOn && (
                        <HoverLabel label="Upload to Bloom">
                          <button
                            type="button"
                            onClick={() => handleUpload(scan.id)}
                            disabled={
                              uploadInProgress === scan.id ||
                              uploadAllRunning ||
                              uploadStatus.text === 'All uploaded' ||
                              uploadStatus.text === 'No images'
                            }
                            className="text-green-600 hover:text-green-800 disabled:opacity-50 disabled:cursor-not-allowed"
                            aria-label="Upload to Bloom"
                          >
                            {uploadInProgress === scan.id ? (
                              'Uploading...'
                            ) : (
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                fill="none"
                                viewBox="0 0 24 24"
                                strokeWidth={1.5}
                                stroke="currentColor"
                                className="w-5 h-5"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5"
                                />
                              </svg>
                            )}
                          </button>
                        </HoverLabel>
                      )}
                      <HoverLabel
                        label={
                          inBloom ? SCAN_IN_BLOOM_DELETE_MESSAGE : 'Delete scan'
                        }
                        wrap={inBloom}
                      >
                        <button
                          type="button"
                          onClick={() => handleDelete(scan)}
                          disabled={
                            inBloom ||
                            deleteInProgress === scan.id ||
                            uploadInProgress === scan.id
                          }
                          // Set apart from View and Upload, behind a divider, so it isn't hit by mistake.
                          className="ml-4 border-l border-gray-200 pl-4 text-red-600 hover:text-red-800 disabled:opacity-50 disabled:cursor-not-allowed"
                          aria-label="Delete scan"
                        >
                          {deleteInProgress === scan.id ? (
                            'Deleting...'
                          ) : (
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              fill="none"
                              viewBox="0 0 24 24"
                              strokeWidth={1.5}
                              stroke="currentColor"
                              className="w-5 h-5"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
                              />
                            </svg>
                          )}
                        </button>
                      </HoverLabel>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination Controls */}
      {!isLoading && totalPages > 1 && (
        <div className="mt-4 flex justify-between items-center">
          <div className="text-sm text-gray-600">
            Page {page} of {totalPages}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPage(1)}
              disabled={page === 1}
              className="px-3 py-1 text-sm border rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              First
            </button>
            <button
              type="button"
              onClick={() => setPage(page - 1)}
              disabled={page === 1}
              className="px-3 py-1 text-sm border rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Previous
            </button>
            <button
              type="button"
              onClick={() => setPage(page + 1)}
              disabled={page === totalPages}
              className="px-3 py-1 text-sm border rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Next
            </button>
            <button
              type="button"
              onClick={() => setPage(totalPages)}
              disabled={page === totalPages}
              className="px-3 py-1 text-sm border rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Last
            </button>
          </div>
        </div>
      )}

      {scanPendingDelete && (
        <DeleteConfirmModal
          plantId={scanPendingDelete.plant_id}
          captureDate={formatDate(scanPendingDelete.capture_date)}
          onConfirm={confirmDelete}
          onCancel={() => setScanPendingDelete(null)}
        />
      )}
    </div>
  );
}
