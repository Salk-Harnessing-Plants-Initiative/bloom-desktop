/**
 * GraviScan Browse Scans: the most recently scanned waves, newest first,
 * 10 per page. Each row is one wave of one experiment. The rows come from
 * scan sessions; no experiment's scans or images are loaded here.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Pagination } from './components/Pagination';
import { downloadGraviscanImages } from './graviscan-download';
import { useToast } from './contexts/ToastContext';
import { DownloadProgressBar } from './components/DownloadProgressBar';
import { downloadKey, useDownloadProgress } from './hooks/useDownloadProgress';
import { BROWSE_WAVES_PAGE_SIZE } from '../types/graviscan';
import type { WaveRow } from '../types/graviscan';

const DEBOUNCE_MS = 300;
const SCAN_STATUS_POLL_MS = 3000;

interface Filters {
  dateFrom: string;
  dateTo: string;
  experimentName: string;
  accession: string;
}

const emptyFilters: Filters = {
  dateFrom: '',
  dateTo: '',
  experimentName: '',
  accession: '',
};

function formatScanDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function BrowseGraviScans() {
  const navigate = useNavigate();
  const [waves, setWaves] = useState<WaveRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    total: number;
    completed: number;
    failed: number;
  } | null>(null);
  const [boxProgress, setBoxProgress] = useState<{
    totalImages: number;
    completedImages: number;
    failedImages: number;
  } | null>(null);
  const [scanActive, setScanActive] = useState(false);
  // Wave downloads this page started that haven't finished, by downloadKey.
  const [startedDownloads, setStartedDownloads] = useState<Set<string>>(
    () => new Set()
  );
  const downloads = useDownloadProgress();
  const { showToast } = useToast();

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only the newest request may update the list, so a slow reply for an
  // earlier page or search can't replace a newer one.
  const requestIdRef = useRef(0);

  const fetchWaves = useCallback(
    async (newPage: number, currentFilters: Filters) => {
      const requestId = ++requestIdRef.current;
      setLoading(true);
      try {
        const activeFilters = Object.fromEntries(
          Object.entries(currentFilters).filter(([, v]) => v !== '')
        );
        const result = await window.electron.database.graviscans.browseWaves({
          page: newPage,
          filters:
            Object.keys(activeFilters).length > 0 ? activeFilters : undefined,
        });
        if (requestId !== requestIdRef.current) return;

        if (result.success && result.data) {
          setWaves(result.data.waves);
          setTotal(result.data.total);
          setPage(result.data.page);
          setLoadError(null);
        } else {
          setLoadError(result.error || 'Unknown error');
        }
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        console.error('[BrowseScans] Failed to fetch waves:', err);
        setLoadError(err instanceof Error ? err.message : 'Unknown error');
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    },
    []
  );

  // Initial fetch
  useEffect(() => {
    fetchWaves(0, emptyFilters);
  }, [fetchWaves]);

  // Poll scan status to disable backup button during active scan
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const status = await window.electron.graviscan.getScanStatus();
        if (!cancelled) setScanActive(status.isActive);
      } catch {
        /* ignore */
      }
    };
    check();
    const interval = setInterval(check, SCAN_STATUS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // Upload progress listeners
  useEffect(() => {
    const cleanupBloom = window.electron.graviscan.onUploadProgress(
      (progress) => {
        setUploadProgress({
          total: progress.total,
          completed: progress.completed,
          failed: progress.failed,
        });
      }
    );
    const cleanupBox = window.electron.graviscan.onBoxBackupProgress(
      (progress) => {
        setBoxProgress({
          totalImages: progress.totalImages,
          completedImages: progress.completedImages,
          failedImages: progress.failedImages,
        });
      }
    );
    return () => {
      cleanupBloom();
      cleanupBox();
    };
  }, []);

  // Clear debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  // Debounced filter change; any change goes back to the first page.
  const handleFilterChange = useCallback(
    (key: keyof Filters, value: string) => {
      const newFilters = { ...filters, [key]: value };
      setFilters(newFilters);

      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        fetchWaves(0, newFilters);
      }, DEBOUNCE_MS);
    },
    [filters, fetchWaves]
  );

  const clearFilters = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setFilters(emptyFilters);
    fetchWaves(0, emptyFilters);
  }, [fetchWaves]);

  const handlePageChange = useCallback(
    (newPage: number) => {
      fetchWaves(newPage, filters);
    },
    [filters, fetchWaves]
  );

  // One download at a time: every row's Download waits while one runs,
  // including while the operator is choosing a folder.
  const downloadRunning = startedDownloads.size > 0 || downloads.size > 0;

  const handleDownload = useCallback(
    async (wave: WaveRow) => {
      const key = downloadKey(wave.experimentId, wave.waveNumber);
      setStartedDownloads((current) => new Set(current).add(key));
      try {
        const message = await downloadGraviscanImages({
          experimentId: wave.experimentId,
          experimentName: wave.experimentName,
          waveNumber: wave.waveNumber,
        });
        if (message) showToast(message);
      } finally {
        setStartedDownloads((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
      }
    },
    [showToast]
  );

  const handleUploadAll = useCallback(async () => {
    setUploading(true);
    setUploadProgress(null);
    setUploadMessage('Backing up all pending scans to Box...');

    try {
      const result = await window.electron.graviscan.uploadAllScans();

      if (
        result.uploaded === 0 &&
        result.skipped === 0 &&
        result.failed === 0
      ) {
        setUploadMessage('No pending or failed scans to back up');
      } else if (result.success) {
        setUploadMessage(
          `Backed up ${result.uploaded} image${result.uploaded !== 1 ? 's' : ''} to Box` +
            (result.skipped > 0 ? `, ${result.skipped} skipped` : '')
        );
      } else {
        setUploadMessage(
          `Box backup completed with ${result.failed} error${result.failed !== 1 ? 's' : ''}` +
            (result.uploaded > 0 ? `, ${result.uploaded} backed up` : '') +
            (result.errors.length > 0 ? `: ${result.errors[0]}` : '')
        );
      }
    } catch (err) {
      setUploadMessage(
        `Box backup failed: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
    } finally {
      setUploading(false);
      setUploadProgress(null);
      setBoxProgress(null);
      setTimeout(() => setUploadMessage(null), 5000);
    }
  }, []);

  const hasFilters = Object.values(filters).some((v) => v !== '');
  const firstLoad = loading && waves.length === 0 && !loadError;

  return (
    <div className="p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <p className="text-sm text-gray-500">
          {total} wave{total !== 1 ? 's' : ''} found
          {loading && !firstLoad && (
            <span className="ml-2 text-gray-400">Loading…</span>
          )}
        </p>
        <button
          disabled={uploading || scanActive}
          onClick={handleUploadAll}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:bg-gray-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {uploading
            ? 'Backing up...'
            : scanActive
              ? 'Scan in progress...'
              : 'Backup to Box'}
        </button>
      </div>

      {scanActive && (
        <div className="mb-4 p-3 rounded-lg border bg-amber-50 border-amber-200">
          <p className="text-sm text-amber-700">
            Please wait, still saving scans...
          </p>
        </div>
      )}

      {/* Upload progress panel */}
      {uploading && (uploadProgress || boxProgress) && (
        <div className="mb-4 p-4 bg-white rounded-lg shadow-sm border border-gray-200">
          {uploadProgress && (
            <div className="mb-2">
              <div className="flex justify-between text-xs font-medium text-gray-600 mb-1">
                <span>Bloom</span>
                <span>
                  {uploadProgress.completed}/{uploadProgress.total}
                  {uploadProgress.failed > 0
                    ? ` (${uploadProgress.failed} failed)`
                    : ''}
                </span>
              </div>
              <div className="w-full bg-gray-200 rounded-full h-3">
                <div
                  className={`h-3 rounded-full transition-all duration-300 ${uploadProgress.total > 0 && uploadProgress.completed === uploadProgress.total ? 'bg-green-500' : 'bg-blue-500'}`}
                  style={{
                    width: `${uploadProgress.total > 0 ? Math.round((uploadProgress.completed / uploadProgress.total) * 100) : 0}%`,
                  }}
                />
              </div>
            </div>
          )}
          {boxProgress && (
            <div>
              <div className="flex justify-between text-xs font-medium text-gray-600 mb-1">
                <span>Box</span>
                <span>
                  {boxProgress.completedImages}/{boxProgress.totalImages}
                  {boxProgress.failedImages > 0
                    ? ` (${boxProgress.failedImages} failed)`
                    : ''}
                </span>
              </div>
              <div className="w-full bg-gray-200 rounded-full h-3">
                <div
                  className={`h-3 rounded-full transition-all duration-300 ${boxProgress.totalImages > 0 && boxProgress.completedImages === boxProgress.totalImages ? 'bg-green-500' : 'bg-amber-500'}`}
                  style={{
                    width: `${boxProgress.totalImages > 0 ? Math.round((boxProgress.completedImages / boxProgress.totalImages) * 100) : 0}%`,
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Upload message toast */}
      {!uploading && uploadMessage && (
        <div className="mb-4 p-3 bg-blue-50 text-blue-700 rounded-lg text-sm">
          {uploadMessage}
        </div>
      )}

      {/* Filter bar */}
      <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4 mb-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div>
            <label
              htmlFor="browse-date-from"
              className="block text-xs font-medium text-gray-500 mb-1"
            >
              Date from
            </label>
            <input
              id="browse-date-from"
              type="date"
              value={filters.dateFrom}
              onChange={(e) => handleFilterChange('dateFrom', e.target.value)}
              className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
          <div>
            <label
              htmlFor="browse-date-to"
              className="block text-xs font-medium text-gray-500 mb-1"
            >
              Date to
            </label>
            <input
              id="browse-date-to"
              type="date"
              value={filters.dateTo}
              onChange={(e) => handleFilterChange('dateTo', e.target.value)}
              className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
          <div>
            <label
              htmlFor="browse-experiment"
              className="block text-xs font-medium text-gray-500 mb-1"
            >
              Experiment
            </label>
            <input
              id="browse-experiment"
              type="text"
              value={filters.experimentName}
              onChange={(e) =>
                handleFilterChange('experimentName', e.target.value)
              }
              placeholder="Search..."
              className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
          <div>
            <label
              htmlFor="browse-accession"
              className="block text-xs font-medium text-gray-500 mb-1"
            >
              Accession
            </label>
            <input
              id="browse-accession"
              type="text"
              value={filters.accession}
              onChange={(e) => handleFilterChange('accession', e.target.value)}
              placeholder="Search..."
              className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
        </div>
        {hasFilters && (
          <button
            onClick={clearFilters}
            className="mt-3 text-sm text-blue-600 hover:text-blue-800"
          >
            Clear all filters
          </button>
        )}
      </div>

      {/* Image downloads copying now */}
      {downloads.size > 0 && (
        <div className="mb-4 p-4 bg-white rounded-lg shadow-sm border border-gray-200">
          {[...downloads.entries()].map(([key, download]) => (
            <DownloadProgressBar
              key={key}
              label={`Downloading ${download.progress.experimentName}, wave ${download.progress.waveNumber}`}
              download={download}
            />
          ))}
        </div>
      )}

      {/* Wave list */}
      {loadError ? (
        <div className="text-center py-12">
          <p className="text-red-600">Couldn&apos;t load waves</p>
          <p className="text-sm text-gray-500 mt-1">{loadError}</p>
        </div>
      ) : firstLoad ? (
        <div className="text-center py-12 text-gray-500">Loading waves...</div>
      ) : waves.length === 0 ? (
        <div className="text-center py-12">
          <p className="text-gray-500 text-lg">
            {hasFilters
              ? 'No waves match your filters'
              : 'No scans have been performed yet'}
          </p>
          {hasFilters && (
            <button
              onClick={clearFilters}
              className="mt-2 text-sm text-blue-600 hover:text-blue-800"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 divide-y divide-gray-100">
          {waves.map((wave) => (
            <div
              key={`${wave.experimentId}:${wave.waveNumber}`}
              data-testid="wave-row"
              className="flex items-center justify-between gap-4 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="text-sm text-gray-900 truncate">
                  <span className="font-semibold">Wave {wave.waveNumber}</span>
                  {' · '}
                  {wave.experimentName}
                  {' · '}
                  <span className="text-gray-600">
                    {wave.scientistName ?? '—'}
                  </span>
                  {wave.needsReview && (
                    <span
                      className="ml-2 text-xs font-medium text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded"
                      title="A plate's QR check in this experiment needs manual review"
                    >
                      Needs Review
                    </span>
                  )}
                </p>
                <p className="text-xs text-gray-400 mt-0.5">
                  Last scanned {formatScanDate(wave.lastScannedAt)}
                </p>
              </div>
              <div className="flex gap-2 flex-shrink-0">
                <button
                  onClick={() =>
                    navigate(
                      `/browse-scans/${wave.experimentId}?wave=${wave.waveNumber}`
                    )
                  }
                  className="px-3 py-1.5 bg-blue-600 text-white rounded text-xs font-medium hover:bg-blue-700 transition-colors"
                >
                  View Images
                </button>
                <button
                  onClick={() => handleDownload(wave)}
                  disabled={scanActive || downloadRunning}
                  title={
                    scanActive
                      ? 'A scan is in progress'
                      : downloadRunning
                        ? 'Another download is running'
                        : `Download Wave ${wave.waveNumber} to a USB drive`
                  }
                  className="px-3 py-1.5 bg-gray-100 text-gray-700 rounded text-xs font-medium hover:bg-gray-200 transition-colors border border-gray-300 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Download
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loadError && (
        <Pagination
          page={page}
          total={total}
          pageSize={BROWSE_WAVES_PAGE_SIZE}
          shown={waves.length}
          onPageChange={handlePageChange}
          noun="waves"
        />
      )}
    </div>
  );
}
