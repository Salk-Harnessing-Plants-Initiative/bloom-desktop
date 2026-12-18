/**
 * GraviScan experiment page: a header read from the experiment and its scan
 * sessions, and its images 10 per page, filtered by scanner and wave in the
 * main process. A preview is loaded only when a row is expanded.
 *
 * `?wave=N` in the link selects that wave when the page opens.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { Pagination } from './components/Pagination';
import { downloadGraviscanImages } from './graviscan-download';
import { DownloadProgressBar } from './components/DownloadProgressBar';
import { downloadKey, useDownloadProgress } from './hooks/useDownloadProgress';
import type {
  ExperimentDetailHeader,
  ExperimentImageRow,
  WaveCycles,
} from '../types/graviscan';
import {
  EXPERIMENT_IMAGES_PAGE_SIZE,
  formatPlateIndex,
} from '../types/graviscan';
import type { WaveMetadataLink } from '../types/database';

// Default column widths in pixels
const COL_DEFAULTS = { icon: 40, filename: 350, plate: 140, wave: 80 };
type ColKey = keyof typeof COL_DEFAULTS;

const resizeHandleStyle: React.CSSProperties = {
  position: 'absolute',
  right: 0,
  top: 0,
  bottom: 0,
  width: 5,
  cursor: 'col-resize',
};

const chipClass = (active: boolean, activeColour: string) =>
  `px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
    active
      ? `${activeColour} text-white`
      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
  }`;

/** "Wave 2: 106 + 1 cycles" */
export function formatWaveCycles(wave: WaveCycles): string {
  const sum = wave.cycles.reduce((a, b) => a + b, 0);
  return `Wave ${wave.waveNumber}: ${wave.cycles.join(' + ')} cycle${sum === 1 ? '' : 's'}`;
}

function parseWave(value: string | null): number | null {
  if (value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function formatDate(iso: string | null) {
  if (!iso) return '—';
  const dt = new Date(iso);
  return `${dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

export function ExperimentDetail() {
  const { experimentId } = useParams<{ experimentId: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [experiment, setExperiment] = useState<ExperimentDetailHeader | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const downloads = useDownloadProgress();
  const [waveLinks, setWaveLinks] = useState<WaveMetadataLink[]>([]);
  const [availableMetadata, setAvailableMetadata] = useState<
    { id: string; name: string }[]
  >([]);
  const [linkWaveNumber, setLinkWaveNumber] = useState<number>(1);
  const [linkAccessionId, setLinkAccessionId] = useState<string>('');
  const [linkError, setLinkError] = useState<string | null>(null);

  // Filters
  const [selectedScanner, setSelectedScanner] = useState<string | null>(null);
  const [selectedWave, setSelectedWave] = useState<number | null>(() =>
    parseWave(searchParams.get('wave'))
  );

  // One page of images
  const [images, setImages] = useState<ExperimentImageRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [imagesLoading, setImagesLoading] = useState(true);
  const [imagesError, setImagesError] = useState<string | null>(null);
  // Only the newest request may update the table, so a slow reply for an
  // earlier page or filter can't replace a newer one.
  const imagesRequestRef = useRef(0);
  const tableBodyRef = useRef<HTMLDivElement>(null);

  // Expanded row — one image at a time, released on collapse
  const [expandedPath, setExpandedPath] = useState<string | null>(null);
  const [expandedImageData, setExpandedImageData] = useState<string | null>(
    null
  );
  const [expandedImageLoading, setExpandedImageLoading] = useState(false);
  const expandedPathRef = useRef<string | null>(null);

  // Resizable column widths
  const [colWidths, setColWidths] = useState({ ...COL_DEFAULTS });
  const colWidthsRef = useRef(colWidths);
  colWidthsRef.current = colWidths;
  const resizeRef = useRef<{
    col: ColKey;
    startX: number;
    startW: number;
  } | null>(null);

  const loadWaveLinks = useCallback(async () => {
    if (!experimentId) return;
    const result =
      await window.electron.database.experiments.listGraviMetadata(
        experimentId
      );
    if (result.success && result.data) {
      setWaveLinks(result.data);
      // Auto-suggest next wave number = max(existing) + 1
      const nextWave =
        result.data.length > 0
          ? Math.max(...result.data.map((l) => l.wave_number)) + 1
          : 0;
      setLinkWaveNumber(nextWave);
    }
  }, [experimentId]);

  const loadAvailableMetadata = useCallback(async () => {
    const result =
      await window.electron.database.graviPlateAccessions.listFiles();
    if (result.success && result.data) {
      setAvailableMetadata(result.data);
    }
  }, []);

  const handleUnlink = async (waveNumber: number) => {
    if (!experimentId) return;
    const result =
      await window.electron.database.experiments.unlinkGraviMetadata(
        experimentId,
        waveNumber
      );
    if (result.success) {
      await loadWaveLinks();
    }
  };

  const handleLink = async () => {
    if (!experimentId || !linkAccessionId) return;
    setLinkError(null);
    const result = await window.electron.database.experiments.linkGraviMetadata(
      experimentId,
      linkWaveNumber,
      linkAccessionId
    );
    if (result.success) {
      setLinkAccessionId('');
      await loadWaveLinks();
    } else {
      setLinkError(result.error || 'Failed to link metadata');
    }
  };

  const collapsePreview = useCallback(() => {
    expandedPathRef.current = null;
    setExpandedPath(null);
    setExpandedImageData(null);
    setExpandedImageLoading(false);
  }, []);

  const loadImages = useCallback(
    async (
      newPage: number,
      scannerId: string | null,
      waveNumber: number | null
    ) => {
      if (!experimentId) return;
      const requestId = ++imagesRequestRef.current;
      setImagesLoading(true);
      try {
        const result =
          await window.electron.database.graviscans.listExperimentImages({
            experimentId,
            scannerId,
            waveNumber,
            page: newPage,
          });
        if (requestId !== imagesRequestRef.current) return;
        if (result.success && result.data) {
          setImages(result.data.images);
          setTotal(result.data.total);
          setPage(result.data.page);
          setImagesError(null);
        } else {
          setImagesError(result.error || 'Unknown error');
        }
      } catch (err) {
        if (requestId !== imagesRequestRef.current) return;
        setImagesError(err instanceof Error ? err.message : 'Unknown error');
      } finally {
        if (requestId === imagesRequestRef.current) setImagesLoading(false);
      }
    },
    [experimentId]
  );

  // Fetch the header
  useEffect(() => {
    if (!experimentId) return;
    setLoading(true);
    window.electron.database.graviscans
      .getExperimentDetail(experimentId)
      .then((result) => {
        if (result.success && result.data) {
          setExperiment(result.data);
        } else {
          setError(result.error || 'Failed to load experiment');
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
    loadWaveLinks();
    loadAvailableMetadata();
  }, [experimentId, loadWaveLinks, loadAvailableMetadata]);

  // The first page of images, whenever the experiment or a filter changes.
  useEffect(() => {
    collapsePreview();
    loadImages(0, selectedScanner, selectedWave);
  }, [loadImages, collapsePreview, selectedScanner, selectedWave]);

  const goToPage = (newPage: number) => {
    collapsePreview();
    if (tableBodyRef.current) tableBodyRef.current.scrollTop = 0;
    loadImages(newPage, selectedScanner, selectedWave);
  };

  // Toggle expand/collapse a file row
  const toggleExpand = useCallback(async (imagePath: string) => {
    if (expandedPathRef.current === imagePath) {
      expandedPathRef.current = null;
      setExpandedPath(null);
      setExpandedImageData(null);
      return;
    }

    expandedPathRef.current = imagePath;
    setExpandedPath(imagePath);
    setExpandedImageData(null);
    setExpandedImageLoading(true);

    try {
      const result = await window.electron.graviscan.readScanImage(imagePath);
      if (
        expandedPathRef.current === imagePath &&
        result.success &&
        result.dataUri
      ) {
        setExpandedImageData(result.dataUri);
      }
    } catch {
      // Image load failed
    } finally {
      if (expandedPathRef.current === imagePath) {
        setExpandedImageLoading(false);
      }
    }
  }, []);

  // Column resize via drag
  const onResizeStart = useCallback((col: ColKey, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    resizeRef.current = {
      col,
      startX: e.clientX,
      startW: colWidthsRef.current[col],
    };

    const onMouseMove = (ev: MouseEvent) => {
      if (!resizeRef.current) return;
      const diff = ev.clientX - resizeRef.current.startX;
      setColWidths((prev) => ({
        ...prev,
        [resizeRef.current!.col]: Math.max(
          40,
          resizeRef.current!.startW + diff
        ),
      }));
    };

    const onMouseUp = () => {
      resizeRef.current = null;
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, []);

  if (loading) {
    return (
      <div className="p-6 max-w-7xl mx-auto text-center py-12 text-gray-500">
        Loading experiment...
      </div>
    );
  }

  const backButton = (
    <button
      onClick={() => navigate('/browse-scans')}
      className="text-blue-600 hover:text-blue-800 text-sm mb-2 inline-flex items-center gap-1"
    >
      <svg
        className="w-4 h-4"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M15 19l-7-7 7-7"
        />
      </svg>
      Browse Scans
    </button>
  );

  if (error || !experiment) {
    return (
      <div className="p-6 max-w-7xl mx-auto">
        {backButton}
        <p className="text-red-500">{error || 'Experiment not found'}</p>
      </div>
    );
  }

  const waveNumbers = experiment.waves.map((w) => w.waveNumber);
  const hasMultipleWaves = waveNumbers.length > 1;
  const scannerNames = new Map(experiment.scanners.map((s) => [s.id, s.name]));
  const verificationOf = (img: ExperimentImageRow) =>
    experiment.verificationStatusMap[`${img.scannerId}:${img.plateIndex}`] ||
    'pending';
  const filtered = selectedScanner !== null || selectedWave !== null;
  const allWavesDownload = downloads.get(downloadKey(experiment.id));
  const needsReview = Object.values(experiment.verificationStatusMap).includes(
    'needs_review'
  );

  return (
    <div className="p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-start justify-between mb-6">
        <div>
          {backButton}
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            {experiment.name}
            {needsReview && (
              <span
                className="text-xs font-medium text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded"
                title="A plate's QR check in this experiment needs manual review"
              >
                Needs Review
              </span>
            )}
          </h1>
        </div>
        {experiment.waves.length > 0 && (
          <button
            onClick={async () => {
              setDownloadingAll(true);
              try {
                await downloadGraviscanImages({
                  experimentId: experiment.id,
                  experimentName: experiment.name,
                });
              } finally {
                setDownloadingAll(false);
              }
            }}
            disabled={downloadingAll || allWavesDownload !== undefined}
            className="px-3 py-1.5 bg-gray-100 text-gray-700 rounded text-sm font-medium hover:bg-gray-200 transition-colors border border-gray-300 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {downloadingAll || allWavesDownload
              ? 'Downloading…'
              : 'Download all waves'}
          </button>
        )}
      </div>

      {allWavesDownload && (
        <div className="mb-6 p-4 bg-white rounded-lg shadow-sm border border-gray-200">
          <DownloadProgressBar
            label="Downloading all waves"
            download={allWavesDownload}
          />
        </div>
      )}

      {/* Metadata summary */}
      <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4 mb-6">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
          {experiment.scientistName && (
            <div>
              <span className="font-medium text-gray-600">Scientist:</span>{' '}
              <span className="text-gray-900">{experiment.scientistName}</span>
            </div>
          )}
          {experiment.phenotypers.length > 0 && (
            <div>
              <span className="font-medium text-gray-600">Phenotyper:</span>{' '}
              <span className="text-gray-900">
                {experiment.phenotypers.join(', ')}
              </span>
            </div>
          )}
          {experiment.accessionName && (
            <div>
              <span className="font-medium text-gray-600">Accession:</span>{' '}
              <span className="text-gray-900">{experiment.accessionName}</span>
            </div>
          )}
        </div>
        {experiment.waves.length > 0 && (
          <div className="mt-3 text-sm">
            <span className="font-medium text-gray-600">Waves:</span>{' '}
            <span className="text-gray-900">
              {experiment.waves.map(formatWaveCycles).join(' · ')}
            </span>
          </div>
        )}

        {/* Wave-scoped linked metadata (GraviScan) */}
        <div className="mt-4">
          <div className="font-medium text-gray-600 mb-2">Linked Metadata</div>
          {waveLinks.length > 0 ? (
            <div className="space-y-1 mb-3">
              {waveLinks.map((link) => (
                <div
                  key={link.id}
                  className="flex items-center justify-between bg-gray-50 px-3 py-2 rounded border border-gray-200 text-sm"
                >
                  <div>
                    <span className="font-medium text-gray-700">
                      Wave {link.wave_number}:
                    </span>{' '}
                    <span className="text-gray-900">{link.accession.name}</span>
                  </div>
                  <button
                    onClick={() => handleUnlink(link.wave_number)}
                    className="text-xs px-2 py-1 text-red-600 hover:bg-red-50 rounded"
                  >
                    Unlink
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-sm text-gray-500 mb-3">
              No metadata linked yet.
            </div>
          )}

          {availableMetadata.length > 0 && (
            <div className="flex items-center gap-2 text-sm">
              <label className="text-gray-600">Wave</label>
              <input
                type="number"
                min={0}
                value={linkWaveNumber}
                onChange={(e) =>
                  setLinkWaveNumber(parseInt(e.target.value, 10) || 0)
                }
                className="w-16 px-2 py-1 border border-gray-300 rounded"
              />
              <select
                value={linkAccessionId}
                onChange={(e) => setLinkAccessionId(e.target.value)}
                className="flex-1 px-2 py-1 border border-gray-300 rounded"
              >
                <option value="">Select metadata file...</option>
                {availableMetadata.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <button
                onClick={handleLink}
                disabled={!linkAccessionId}
                className="px-3 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Link
              </button>
            </div>
          )}
          {linkError && (
            <div className="text-sm text-red-600 mt-2">{linkError}</div>
          )}
        </div>
      </div>

      {/* Scanner filter chips */}
      <div className="flex flex-wrap gap-2 mb-3">
        <button
          onClick={() => setSelectedScanner(null)}
          className={chipClass(selectedScanner === null, 'bg-blue-600')}
        >
          All scanners
        </button>
        {experiment.scanners.map((scanner) => (
          <button
            key={scanner.id}
            onClick={() =>
              setSelectedScanner(
                selectedScanner === scanner.id ? null : scanner.id
              )
            }
            className={chipClass(selectedScanner === scanner.id, 'bg-blue-600')}
          >
            {scanner.name}
          </button>
        ))}
      </div>

      {/* Wave filter chips (when there are several waves, or one is selected) */}
      {(hasMultipleWaves || selectedWave !== null) && (
        <div className="flex flex-wrap gap-2 mb-6">
          <button
            onClick={() => setSelectedWave(null)}
            className={chipClass(selectedWave === null, 'bg-purple-600')}
          >
            All waves
          </button>
          {waveNumbers.map((wave) => (
            <button
              key={wave}
              onClick={() =>
                setSelectedWave(selectedWave === wave ? null : wave)
              }
              className={chipClass(selectedWave === wave, 'bg-purple-600')}
            >
              Wave {wave}
            </button>
          ))}
        </div>
      )}

      {/* File list table */}
      {imagesError ? (
        <div className="text-center py-12">
          <p className="text-red-600">Couldn&apos;t load images</p>
          <p className="text-sm text-gray-500 mt-1">{imagesError}</p>
        </div>
      ) : imagesLoading && images.length === 0 ? (
        <div className="text-center py-12 text-gray-500">Loading images...</div>
      ) : images.length === 0 ? (
        <div className="text-center py-12 text-gray-500">
          {filtered
            ? 'No images match the current filters'
            : 'No images in this experiment'}
        </div>
      ) : (
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
          {/* Table header */}
          <div className="flex bg-gray-50 border-b text-xs font-medium text-gray-500 uppercase tracking-wider select-none">
            <div
              style={{ width: colWidths.icon, minWidth: 40 }}
              className="flex-shrink-0 px-2 py-3"
            />
            <div
              style={{ width: colWidths.filename, minWidth: 100 }}
              className="flex-shrink-0 px-3 py-3 relative"
            >
              Filename
              <div
                style={resizeHandleStyle}
                className="hover:bg-blue-300"
                onMouseDown={(e) => onResizeStart('filename', e)}
              />
            </div>
            <div
              style={{ width: colWidths.plate, minWidth: 80 }}
              className="flex-shrink-0 px-3 py-3 relative"
            >
              Plate ID
              <div
                style={resizeHandleStyle}
                className="hover:bg-blue-300"
                onMouseDown={(e) => onResizeStart('plate', e)}
              />
            </div>
            {hasMultipleWaves && (
              <div
                style={{ width: colWidths.wave, minWidth: 50 }}
                className="flex-shrink-0 px-3 py-3 relative"
              >
                Wave
                <div
                  style={resizeHandleStyle}
                  className="hover:bg-blue-300"
                  onMouseDown={(e) => onResizeStart('wave', e)}
                />
              </div>
            )}
            {imagesLoading && (
              <div className="ml-auto px-3 py-3 normal-case tracking-normal text-gray-400">
                Loading…
              </div>
            )}
          </div>

          {/* Table body */}
          <div
            ref={tableBodyRef}
            className="overflow-y-auto"
            style={{ maxHeight: 'calc(100vh - 420px)' }}
          >
            {images.map((img) => {
              const verification = verificationOf(img);
              return (
                <div key={img.id} data-testid="image-row">
                  {/* File row */}
                  <div
                    className={`flex border-b cursor-pointer transition-colors ${
                      expandedPath === img.path
                        ? 'bg-blue-50 border-blue-200'
                        : 'hover:bg-gray-50'
                    }`}
                    onClick={() => toggleExpand(img.path)}
                  >
                    {/* TIFF icon */}
                    <div
                      style={{ width: colWidths.icon, minWidth: 40 }}
                      className="flex-shrink-0 px-2 py-2.5 flex items-center justify-center"
                    >
                      <svg
                        className="w-5 h-5 text-gray-400"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={1.5}
                          d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"
                        />
                      </svg>
                    </div>
                    {/* Filename */}
                    <div
                      style={{ width: colWidths.filename, minWidth: 100 }}
                      className="flex-shrink-0 px-3 py-2.5 overflow-x-auto whitespace-nowrap text-sm text-gray-900 font-medium"
                      title={img.filename}
                    >
                      {img.filename}
                    </div>
                    {/* Plate ID */}
                    <div
                      style={{ width: colWidths.plate, minWidth: 80 }}
                      className="flex-shrink-0 px-3 py-2.5 overflow-x-auto whitespace-nowrap text-sm text-gray-600 flex items-center gap-1.5"
                      title={formatPlateIndex(img.plateIndex)}
                    >
                      {formatPlateIndex(img.plateIndex)}
                      {verification === 'needs_review' && (
                        <span
                          className="text-xs font-medium text-amber-600"
                          title="QR plate mapping inconsistent — needs manual review"
                        >
                          Needs Review
                        </span>
                      )}
                      {verification === 'verified' && (
                        <span className="text-xs text-green-600">✓</span>
                      )}
                    </div>
                    {/* Wave number */}
                    {hasMultipleWaves && (
                      <div
                        style={{ width: colWidths.wave, minWidth: 50 }}
                        className="flex-shrink-0 px-3 py-2.5 text-sm text-gray-600"
                      >
                        {img.waveNumber}
                      </div>
                    )}
                  </div>

                  {/* Expanded detail row */}
                  {expandedPath === img.path && (
                    <div className="border-b border-blue-200 bg-blue-50/50 p-5">
                      <div className="flex gap-6">
                        {/* Image preview */}
                        <div className="flex-shrink-0">
                          {expandedImageLoading ? (
                            <div className="w-[300px] h-[225px] bg-gray-200 animate-pulse rounded-lg flex items-center justify-center text-gray-400 text-sm">
                              Loading preview...
                            </div>
                          ) : expandedImageData ? (
                            <img
                              src={expandedImageData}
                              alt={img.filename}
                              className="max-w-[400px] max-h-[300px] rounded-lg border border-gray-200 shadow-sm"
                            />
                          ) : (
                            <div className="w-[300px] h-[225px] bg-gray-100 rounded-lg flex items-center justify-center text-gray-400 text-sm">
                              Failed to load preview
                            </div>
                          )}
                        </div>
                        {/* Metadata */}
                        <div className="text-sm space-y-2 pt-1">
                          <div>
                            <span className="font-medium text-gray-500">
                              Capture Date:
                            </span>{' '}
                            <span className="text-gray-900">
                              {formatDate(img.captureDate)}
                            </span>
                          </div>
                          {img.transplantDate && (
                            <div>
                              <span className="font-medium text-gray-500">
                                Transplant Date:
                              </span>{' '}
                              <span className="text-gray-900">
                                {formatDate(img.transplantDate)}
                              </span>
                            </div>
                          )}
                          {img.customNote && (
                            <div>
                              <span className="font-medium text-gray-500">
                                Note:
                              </span>{' '}
                              <span className="text-gray-900">
                                {img.customNote}
                              </span>
                            </div>
                          )}
                          {img.plateBarcode && (
                            <div>
                              <span className="font-medium text-gray-500">
                                Barcode:
                              </span>{' '}
                              <span className="text-gray-900">
                                {img.plateBarcode}
                              </span>
                            </div>
                          )}
                          <div>
                            <span className="font-medium text-gray-500">
                              Scanner:
                            </span>{' '}
                            <span className="text-gray-900">
                              {scannerNames.get(img.scannerId) ?? 'Unknown'}
                            </span>
                          </div>
                          <div>
                            <span className="font-medium text-gray-500">
                              Grid:
                            </span>{' '}
                            <span className="text-gray-900">
                              {img.gridMode}
                            </span>
                          </div>
                          <div>
                            <span className="font-medium text-gray-500">
                              Plate:
                            </span>{' '}
                            <span className="text-gray-900">
                              {formatPlateIndex(img.plateIndex)}
                            </span>
                          </div>
                          {hasMultipleWaves && (
                            <div>
                              <span className="font-medium text-gray-500">
                                Wave:
                              </span>{' '}
                              <span className="text-gray-900">
                                {img.waveNumber}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!imagesError && (
        <Pagination
          page={page}
          total={total}
          pageSize={EXPERIMENT_IMAGES_PAGE_SIZE}
          shown={images.length}
          onPageChange={goToPage}
          noun="images"
        />
      )}
    </div>
  );
}
