/**
 * Type definitions for GraviScan functionality.
 */

// =============================================================================
// Scan Timing Constants
// Empirical values from Epson Perfection V39 at 1200dpi with 2 scanners.
// Measured: ~1m15s for 2 grids, ~2m36s for 4 grids.
// Minimum interval must exceed the total cycle scan time.
// =============================================================================

/** Minimum scan interval in minutes (must be > worst-case cycle time of ~2m36s for 4 grids) */
export const MIN_SCAN_INTERVAL_MINUTES = 3;

/**
 * Detected scanner at runtime.
 * USB details are ephemeral and detected when scanning for devices.
 */
export interface DetectedScanner {
  name: string;
  scanner_id: string;
  usb_bus: number;
  usb_device: number;
  usb_port: string;
  is_available: boolean;
  vendor_id: string;
  product_id: string;
  sane_name?: string; // SANE device identifier (e.g., "epkowa:usb:001:005")
}

/**
 * GraviScan configuration from database.
 */
export interface GraviConfig {
  id: string;
  grid_mode: '2grid' | '4grid';
  resolution: number;
  format: string; // Reserved for future format selection
  usb_signature: string | null; // Reserved for future USB signature caching
  updatedAt: Date;
}

/**
 * Input for saving GraviScan configuration.
 */
export interface GraviConfigInput {
  grid_mode: '2grid' | '4grid';
  resolution: number;
}

/**
 * GraviScanner record from database.
 * Includes USB port info for scanner re-identification across app restarts.
 */
export interface GraviScanner {
  id: string;
  name: string;
  display_name: string | null; // User-assigned slot name (e.g., "Scanner 1")
  vendor_id: string;
  product_id: string;
  usb_port: string | null; // Stable USB port identifier (e.g., "1-2")
  usb_bus: number | null; // USB bus number
  usb_device: number | null; // USB device number (can change on replug)
  grid_mode: string; // "2grid" or "4grid"
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * GraviScan record from database - represents a single scan operation.
 */
export interface GraviScan {
  id: string;
  experiment_id: string;
  phenotyper_id: string;
  scanner_id: string;
  session_id: string | null;
  cycle_number: number | null;
  wave_number: number;
  plate_barcode: string | null;
  transplant_date: Date | null;
  custom_note: string | null;
  path: string;
  capture_date: Date;
  grid_mode: string;
  plate_index: string;
  resolution: number;
  format: string;
  deleted: boolean;
}

/**
 * GraviScanSession record - groups scans from a single "Start Scan" click.
 */
export interface GraviScanSession {
  id: string;
  experiment_id: string;
  phenotyper_id: string;
  scan_mode: string;
  interval_seconds: number | null;
  duration_seconds: number | null;
  total_cycles: number | null;
  started_at: Date;
  completed_at: Date | null;
  cancelled: boolean;
}

/**
 * GraviScan with all related data, returned by the browse query.
 */
export interface GraviScanWithRelations extends GraviScan {
  experiment: {
    id: string;
    name: string;
    species: string;
    experiment_type: string;
    scientist?: { id: string; name: string; email: string } | null;
  };
  phenotyper: { id: string; name: string; email: string };
  scanner: { id: string; name: string; display_name?: string | null };
  images: GraviImage[];
  session: GraviScanSession | null;
}

/**
 * Experiment with all its GraviScans and related data, returned by experiment-based browse.
 */
export interface ExperimentWithScans {
  id: string;
  name: string;
  species: string;
  scientist?: { id: string; name: string; email: string } | null;
  accession?: { id: string; name: string } | null;
  scans: GraviScanWithRelations[];
  /** Verification status per plate: "scannerId:plateIndex" → status */
  verificationStatusMap?: Record<string, string>;
  /** Whether any plate assignment has needs_review status */
  hasNeedsReview?: boolean;
}

/**
 * GraviImage record from database - represents an image from a scan.
 */
export interface GraviImage {
  id: string;
  graviscan_id: string;
  path: string;
  status: string; // Bloom upload: "pending" | "uploaded" | "failed"
  box_status: string; // Box backup: "pending" | "uploaded" | "failed"
}

/**
 * Platform information for GraviScan support.
 */
export interface GraviScanPlatformInfo {
  supported: boolean;
  backend: 'sane' | 'twain' | 'unsupported';
  mock_enabled: boolean;
  system_name?: string | null;
}

/**
 * Available resolutions for GraviScan (DPI).
 *
 * Trimmed to the V600 empirically-validated set per #232 +
 * investigation summary 2026-05-18 Section 2.2. The previous range
 * (200–6400) included values (3200, 6400) outside the validated
 * wedge envelope. The UI dropdown and any code that produces fresh
 * resolution values SHALL select from this set.
 *
 * Pre-trim persisted values may still exist on `GraviConfig.resolution`
 * — use `LegacyGraviScanResolution` for DB-read code paths and
 * `isValidResolution` to narrow to `GraviScanResolution`.
 */
export const GRAVISCAN_RESOLUTIONS = [200, 400, 600, 800, 1200, 1600] as const;

/**
 * How many images one page of the Capture Scan page's Scan Files panel shows.
 * The panel pages through the current scan session; earlier sessions are
 * viewed in Browse Scans.
 */
export const SCAN_FILES_PAGE_SIZE = 10;

// ─── Browse Scans ──────────────────────────────────────────────────────────

/** Waves per page on the GraviScan Browse Scans list. */
export const BROWSE_WAVES_PAGE_SIZE = 10;

/** Images per page on a GraviScan experiment's page. */
export const EXPERIMENT_IMAGES_PAGE_SIZE = 10;

/** One row of the Browse Scans list: one wave of one experiment. */
export interface WaveRow {
  experimentId: string;
  experimentName: string;
  scientistName: string | null;
  waveNumber: number;
  /** Start of the wave's newest scan session (ISO). */
  lastScannedAt: string;
  /**
   * The experiment has a plate whose QR check needs review. Plates belong to
   * the experiment, not a wave, so every wave of it shows this.
   */
  needsReview: boolean;
}

export interface BrowseWavesFilters {
  experimentName?: string;
  accession?: string;
  /** YYYY-MM-DD; keeps waves with a session started on or after this day. */
  dateFrom?: string;
  /** YYYY-MM-DD; keeps waves with a session started on or before this day. */
  dateTo?: string;
}

export interface BrowseWavesResult {
  waves: WaveRow[];
  /** Waves matching the filters. */
  total: number;
  /** The page returned, counted from 0. */
  page: number;
}

/** A wave of an experiment and the set cycles of each of its sessions. */
export interface WaveCycles {
  waveNumber: number;
  /** Set cycles (`total_cycles`) of each session of the wave, oldest first. */
  cycles: number[];
}

/** An experiment's page header, read without its scan or image rows. */
export interface ExperimentDetailHeader {
  id: string;
  name: string;
  species: string;
  scientistName: string | null;
  accessionName: string | null;
  phenotypers: string[];
  waves: WaveCycles[];
  scanners: Array<{ id: string; name: string }>;
  /** Verification status per plate: "scannerId:plateIndex" → status */
  verificationStatusMap: Record<string, string>;
}

/** One row of an experiment's image table. */
export interface ExperimentImageRow {
  id: string;
  path: string;
  filename: string;
  /** Bloom upload status */
  status: string;
  scannerId: string;
  plateIndex: string;
  plateBarcode: string | null;
  /** ISO */
  captureDate: string;
  waveNumber: number;
  cycleNumber: number | null;
  gridMode: string;
  /** ISO */
  transplantDate: string | null;
  customNote: string | null;
}

export interface ExperimentImagesQuery {
  experimentId: string;
  scannerId?: string | null;
  waveNumber?: number | null;
  /** Counted from 0. */
  page?: number;
}

export interface ExperimentImagesResult {
  images: ExperimentImageRow[];
  /** Images matching the filters. */
  total: number;
  /** The page returned, counted from 0. */
  page: number;
}

export type GraviScanResolution = (typeof GRAVISCAN_RESOLUTIONS)[number];

/**
 * Union of the current valid set plus historical values that may still
 * appear in persisted DB rows from before the #232 trim. DB-read code
 * paths SHALL type-narrow via `isValidResolution()` before assigning to
 * a `GraviScanResolution`.
 */
export type LegacyGraviScanResolution = GraviScanResolution | 3200 | 6400;

/**
 * Type-guard: narrows an arbitrary `number` (e.g., from a DB read) to
 * `GraviScanResolution` if it is in the current validated set.
 *
 * Renderer code that reads `GraviConfig.resolution` SHALL use this
 * helper to avoid a TypeScript compile error after the #232 trim,
 * AND to handle stale-value cases gracefully at runtime (e.g.,
 * surface a "pick a new value" prompt to the operator).
 */
export function isValidResolution(value: number): value is GraviScanResolution {
  return (GRAVISCAN_RESOLUTIONS as readonly number[]).includes(value);
}

/**
 * Grid mode options.
 */
export type GridMode = '2grid' | '4grid';

/**
 * Plate indices by grid mode.
 */
export const PLATE_INDICES: Record<GridMode, string[]> = {
  '2grid': ['00', '01'],
  '4grid': ['00', '01', '10', '11'],
};

/**
 * Scanner state during scan operations.
 */
export type ScannerState =
  | 'idle'
  | 'scanning'
  | 'waiting'
  | 'complete'
  | 'error';

/**
 * Per-scanner state for tracking scan progress.
 */
export interface ScannerPanelState {
  scannerId: string;
  name: string;
  enabled: boolean;
  isOnline: boolean;
  isBusy: boolean;
  state: ScannerState;
  progress: number;
  outputFilename: string;
  lastError?: string;
}

/**
 * Plate assignment - maps a plate position to a plant barcode.
 * Used to track which plant is on which plate position.
 */
export type VerificationStatus =
  | 'pending'
  | 'verified'
  | 'swapped'
  | 'unreadable'
  | 'skipped'
  | 'needs_review';

export interface PlateAssignment {
  plateIndex: string; // "00", "01", "10", "11"
  plantBarcode: string | null; // Plant barcode or null if not assigned
  transplantDate: string | null; // ISO date string (YYYY-MM-DD) or null
  customNote: string | null; // Free-form metadata text or null
  selected: boolean; // Whether this plate is selected for scanning
  verificationStatus: VerificationStatus; // QR verification result
}

/**
 * Plate metadata from GraviScan accession data.
 * Used for plate-level assignment on the Scan page (vs barcode-level for CylScan).
 */
export interface AvailablePlate {
  id: string; // GraviPlateAccession database ID
  plate_id: string; // Human-readable plate identifier (e.g., "PLATE_001")
  accession: string; // Accession/genotype line (e.g., "Ara-1")
  transplant_date: string | null; // ISO date from metadata CSV; copied to assignment on barcode pick
  custom_note: string | null; // User-defined note from metadata CSV
  sectionCount: number; // Number of sections on this plate
  plantQrCodes: string[]; // All plant QR codes from sections
}

/**
 * Create plate assignments for a grid mode.
 */
export function createPlateAssignments(gridMode: GridMode): PlateAssignment[] {
  return PLATE_INDICES[gridMode].map(
    (plateIndex): PlateAssignment => ({
      plateIndex,
      plantBarcode: null,
      transplantDate: null,
      customNote: null,
      selected: true,
      verificationStatus: 'pending',
    })
  );
}

const PLATE_INDEX_LABELS: Record<string, string> = {
  '00': 'A(00)',
  '01': 'B(01)',
  '10': 'C(10)',
  '11': 'D(11)',
};

/**
 * Get plate label for display - e.g., "A(00)", "B(01)", "C(10)", "D(11)".
 */
export function getPlateLabel(plateIndex: string): string {
  return PLATE_INDEX_LABELS[plateIndex] ?? plateIndex;
}

/**
 * Format a plate index for display — standalone version without gridMode.
 */
export function formatPlateIndex(plateIndex: string): string {
  return PLATE_INDEX_LABELS[plateIndex] ?? plateIndex;
}

/**
 * Scanner assignment - maps a slot name to a detected scanner.
 * Used for user-selected scanner configuration.
 */
export interface ScannerAssignment {
  slot: string; // "Scanner 1", "Scanner 2", etc.
  scannerId: string | null; // Assigned scanner ID or null if not assigned
  usbPort: string | null; // USB port for display (e.g., "1-2")
  gridMode: '2grid' | '4grid'; // Per-scanner grid mode
}

/**
 * Default number of scanner slots to start with (user can add more).
 */
export const DEFAULT_SCANNER_SLOTS = 1;

/**
 * Maximum number of scanner slots allowed.
 */
export const MAX_SCANNER_SLOTS = 10;

/**
 * Generate a single scanner slot name.
 */
export function generateScannerSlotName(index: number): string {
  return `Scanner ${index + 1}`;
}

/**
 * Generate default scanner slot names.
 */
export function generateScannerSlots(
  count: number = DEFAULT_SCANNER_SLOTS
): string[] {
  return Array.from({ length: count }, (_, i) => generateScannerSlotName(i));
}

/**
 * Create an empty scanner assignment for a slot.
 */
export function createEmptyScannerAssignment(
  slotIndex: number
): ScannerAssignment {
  return {
    slot: generateScannerSlotName(slotIndex),
    scannerId: null,
    usbPort: null,
    gridMode: '2grid', // Default to 2-grid
  };
}

/**
 * Result of a USB reset operation.
 * Returns per-scanner status after shutdown → clear → re-detect → re-initialize cycle.
 */
export interface ResetUsbResult {
  success: boolean;
  scanners: { id: string; status: 'ready' | 'disconnected' | 'error' }[];
  error?: string;
}

// =============================================================================
// Image download (graviscan:download-images)
// =============================================================================

export interface DownloadImagesParams {
  experimentId: string;
  experimentName: string;
  /** The wave to download. Downloads are always one wave at a time: a whole
   * experiment can be terabytes. */
  waveNumber: number;
}

/**
 * Why a download didn't finish normally. All but 'failed' mean nothing was
 * written; 'failed' means writing stopped part-way (e.g. the drive was
 * unplugged), and `copied` files are in `savedTo`.
 */
export type DownloadRefusalReason =
  | 'not-enough-space'
  | 'scan-in-progress'
  | 'already-downloading'
  | 'wave-required'
  | 'cancelled'
  | 'no-drive'
  | 'read-only-drive'
  | 'not-external'
  | 'failed';

export interface DownloadImagesResult {
  success: boolean;
  /** Files the download tried to copy. */
  total: number;
  copied: number;
  errors: string[];
  savedTo?: string;
  reason?: DownloadRefusalReason;
  /** For 'not-enough-space': bytes the files need, and bytes usable now. */
  neededBytes?: number;
  freeBytes?: number;
}

/** Sent on graviscan:download-progress while files are copied. */
export interface DownloadProgress {
  experimentId: string;
  experimentName: string;
  waveNumber: number;
  filesDone: number;
  filesTotal: number;
  bytesDone: number;
  bytesTotal: number;
  /** True on the last event, sent when the download ends for any reason. */
  done: boolean;
}
