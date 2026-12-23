/**
 * Type definitions for the Electron API exposed to the renderer process.
 *
 * This file defines the `window.electron` API that is exposed via the preload script
 * using contextBridge.exposeInMainWorld().
 */

import {
  CameraSettings,
  CameraConfigureResult,
  CameraSettingsWithSource,
  CapturedImage,
  DetectedCamera,
} from './camera';
import { MachineConfig, ValidationResult, Scanner } from '../main/config-store';
import {
  DAQSettings,
  DAQInitializeResponse,
  DAQCleanupResponse,
  DAQRotateResponse,
  DAQStepResponse,
  DAQHomeResponse,
  DAQStatusResponse,
} from './daq';
import { ScannerAPI } from './scanner';
import type { ExperimentLatestScan } from './experiment-recency';
import type { AttachSwitchCheck } from './experiment-attach';
import type { AccessionFileMatch } from './accession-search';
import type { SpeciesAPI } from './species';
import type {
  ExperimentScanCount,
  ExperimentScanDay,
  ScanFilter,
} from './scan-groups';
import type {
  CameraSettingsReference,
  ConfirmCameraSettingsInput,
  ExperimentCameraSettingsInfo,
  ExperimentCameraSettingsStatus,
} from './experiment-camera-settings';
import {
  DatabaseResponse,
  ExperimentWithRelations,
  ScanWithRelations,
  ScanWithRecentSummary,
  Experiment,
  Scan,
  Phenotyper,
  Scientist,
  Accessions,
  ExperimentCreateData,
  ExperimentUpdateData,
  ScanCreateData,
  PhenotyperCreateData,
  ScientistCreateData,
  ImageCreateData,
  ScanFilters,
  PaginatedScanFilters,
  PaginatedScansResponse,
  PaginatedScanSummariesResponse,
  ScanSummary,
  ScansExportData,
  ScansExportProgress,
} from './database';
import { UploadResult } from '../main/image-uploader';
import type {
  ScanListFilters,
  UploadAllDone,
  UploadAllProgress,
  UploadAllStatus,
} from './upload-all';
import {
  ResetUsbResult,
  ScannerStatusRow,
  SaveScannersInput,
  DetectScannersResult,
  GetConfigResult,
  SaveConfigResult,
  SaveScannersToDBResult,
  GetScanStatusResult,
  GraviConfigInput,
  GraviWedgeEvent,
  ParsedWorkbook,
  UploadAllScansResult,
  ReadScanImageResult,
  BoxBackupProgress,
  QRVerifyPlateInput,
  QRVerifyPlateResult,
  QRVerifyPlatesResult,
} from './graviscan';
import type {
  CylinderWaveCreateInput,
  CylinderWaveDateChangeInput,
  CylinderPlantDatesInput,
  CylinderPlantInfo,
  CylinderPlantUseWaveDatesInput,
  CylinderWaveSameDatesInput,
  CylinderWaveDatesPerPlantInput,
  CylinderWaveInfo,
} from './cylinder-wave';
import type {
  GraviScanCreateInput,
  graviscansCreate,
  graviscansGetMaxWaveNumber,
  CheckBarcodeUniqueInWaveInput,
  graviscansCheckBarcodeUniqueInWave,
  UpdateGridTimestampsInput,
  graviscansUpdateGridTimestamps,
  BrowseByExperimentArgs,
  graviscansBrowseByExperiment,
  graviscansExperimentDetail,
  GraviScanSessionCreateInput,
  graviscanSessionsCreate,
  GraviScanSessionCompleteInput,
  graviscanSessionsComplete,
  graviscanPlateAssignmentsList,
  PlateAssignmentUpsertInput,
  graviscanPlateAssignmentsUpsertMany,
  GraviPlateInput,
  graviPlateAccessionsCreateWithSections,
  graviPlateAccessionsList,
  graviPlateAccessionsListFiles,
  graviPlateAccessionsDelete,
  linkGraviMetadata,
  unlinkGraviMetadata,
  listGraviMetadata,
} from '../main/database-handlers';

/**
 * Hand-duplicated mirrors of shapes declared in
 * `src/main/graviscan/start-scan-paths.ts` (`StartScanPathRequest`, the
 * Start Scan request), `src/main/graviscan/session-handlers.ts`
 * (`startScan`/`cancelScan`'s return shapes) and
 * `src/main/graviscan/image-handlers.ts` (`getOutputDir`'s return shape).
 * Not imported directly — this file is shared code, and shared code may
 * not import from `main/graviscan/` (mode-specific; the
 * `no-restricted-imports` ESLint rule reserves that for `main.ts`, the
 * orchestrator). Keep these in sync by hand if those signatures change.
 */
interface GraviStartScanScanner {
  scannerId: string;
  saneName: string;
  plates: Array<{
    plate_index: string;
    grid_mode: string;
    resolution: number;
    plate_barcode?: string | null;
    /** "YYYY-MM-DD", or null. */
    transplant_date?: string | null;
    custom_note?: string | null;
  }>;
}
/** A session scan. The main process builds every path. */
interface GraviSessionScanParams {
  test?: false;
  /** Every enabled scanner in page order; sets each file's `Sc{K}`. */
  scannerOrder: string[];
  /** Scanners with plates to scan. */
  scanners: GraviStartScanScanner[];
  interval?: { intervalSeconds: number; durationSeconds: number };
  metadata: {
    experimentId: string;
    phenotyperId: string;
    resolution: number;
    sessionId?: string;
    waveNumber: number;
  };
}
/** A one-shot test scan of every plate, saved under `test/`. */
interface GraviTestScanParams {
  test: true;
  scanners: GraviStartScanScanner[];
}
type GraviStartScanParams = GraviSessionScanParams | GraviTestScanParams;
interface GraviStartOrCancelScanResult {
  success: boolean;
  error?: string;
  /** Start Scan only: output path per job key `${scannerId}:${plateIndex}`. */
  outputPaths?: Record<string, string>;
  /** Start Scan only: the session row the main process created. */
  sessionId?: string;
}
/**
 * The last session that ended (in `getScanStatus` while none is active),
 * so the scan page can show its outcome and QR result after returning.
 * Mirrors `LastSessionSummary` in the main process.
 */
export interface GraviLastSession {
  sessionId: string;
  experimentId: string;
  waveNumber: number;
  outcome: 'completed' | 'cancelled' | 'failed';
  /** The QR check is still running; its results arrive as live events. */
  verifying: boolean;
  verification: QRVerifyPlatesResult | null;
}
interface GraviGetOutputDirResult {
  success: boolean;
  path?: string;
  error?: string;
}

/**
 * Hardware availability report returned by `python:check-hardware`.
 * Shared between the preload contract here and any renderer component
 * that displays it (currently `MachineConfiguration.tsx`'s Hardware
 * Diagnostics section) to avoid two independently-drifting copies.
 */
export interface HardwareStatus {
  camera: {
    library_available: boolean;
    devices_found: number;
    available: boolean;
  };
  daq: {
    library_available: boolean;
    devices_found: number;
    available: boolean;
  };
}

/**
 * Python backend API
 */
export interface PythonAPI {
  /**
   * Send a command to the Python backend
   * @param command - Command object to send
   * @returns Promise resolving to the response data
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sendCommand: (command: object) => Promise<any>;

  /**
   * Get Python backend version
   * @returns Promise resolving to version info
   */
  getVersion: () => Promise<{ version: string }>;

  /**
   * Check hardware availability
   * @returns Promise resolving to hardware status with detailed info
   */
  checkHardware: () => Promise<HardwareStatus>;

  /**
   * Restart the Python subprocess
   * @returns Promise resolving when restart is complete. `error` is
   *   present when `success` is `false` (see main.ts's `python:restart`
   *   handler, which never rejects — it always resolves).
   */
  restart: () => Promise<{ success: boolean; error?: string }>;

  /**
   * Register callback for Python status updates
   * @param callback - Function to call with status messages
   * @returns Cleanup function to remove the listener
   */
  onStatus: (callback: (status: string) => void) => () => void;

  /**
   * Register callback for Python errors
   * @param callback - Function to call with error messages
   * @returns Cleanup function to remove the listener
   */
  onError: (callback: (error: string) => void) => () => void;
}

/**
 * Camera API
 */
export interface CameraAPI {
  /**
   * Connect to the camera
   * @param settings - Camera configuration settings
   * @returns Promise resolving to connection success
   */
  connect: (settings: CameraSettings) => Promise<boolean>;

  /**
   * Disconnect from the camera
   * @returns Promise resolving to disconnection success
   */
  disconnect: () => Promise<boolean>;

  /**
   * Configure camera settings
   * @param settings - Camera settings to apply
   * @returns Whether the camera accepted the settings, and why not if it didn't
   */
  configure: (
    settings: Partial<CameraSettings>
  ) => Promise<CameraConfigureResult>;

  /**
   * Capture a single frame
   * @param settings - Optional camera settings to apply before capture
   * @returns Promise resolving to captured image data
   */
  capture: (settings?: Partial<CameraSettings>) => Promise<CapturedImage>;

  /**
   * Get camera status
   * @returns Promise resolving to camera status
   */
  getStatus: () => Promise<{
    connected: boolean;
    mock: boolean;
    available: boolean;
  }>;

  /**
   * Get current camera settings
   * @returns Promise resolving to current camera settings (or null if not configured)
   */
  getSettings: () => Promise<CameraSettingsWithSource | null>;

  /**
   * Register callback for camera trigger events
   * @param callback - Function to call when camera is triggered
   * @returns Cleanup function to remove the listener
   */
  onTrigger: (callback: () => void) => () => void;

  /**
   * Register callback for captured images
   * @param callback - Function to call with captured image data
   * @returns Cleanup function to remove the listener
   */
  onImageCaptured: (callback: (image: CapturedImage) => void) => () => void;

  /**
   * Start streaming frames from the camera
   * Frames will be delivered via onFrame callback at ~5 FPS
   * @param settings - Optional camera settings to apply before streaming
   * @returns Promise resolving to streaming start success
   */
  startStream: (
    settings?: Partial<CameraSettings>
  ) => Promise<{ success: boolean; error?: string }>;

  /**
   * Stop streaming frames from the camera
   * @returns Promise resolving to streaming stop success
   */
  stopStream: () => Promise<{ success: boolean; error?: string }>;

  /**
   * Register callback for streaming frames
   * @param callback - Function to call with each frame (called at ~5 FPS during streaming)
   * @returns Cleanup function to remove the listener
   */
  onFrame: (callback: (image: CapturedImage) => void) => () => void;

  /**
   * Detect available cameras on the network
   * @returns Promise resolving to list of detected cameras
   */
  detectCameras: () => Promise<{
    success: boolean;
    cameras: DetectedCamera[];
    error?: string;
  }>;
}

/**
 * DAQ API
 */
export interface DAQAPI {
  /**
   * Initialize DAQ with settings
   * @param settings - DAQ configuration settings
   * @returns Promise resolving to initialization response
   */
  initialize: (settings: DAQSettings) => Promise<DAQInitializeResponse>;

  /**
   * Clean up DAQ resources
   * @returns Promise resolving to cleanup response
   */
  cleanup: () => Promise<DAQCleanupResponse>;

  /**
   * Rotate turntable by degrees
   * @param degrees - Degrees to rotate (positive = clockwise, negative = counter-clockwise)
   * @returns Promise resolving to rotation response with new position
   */
  rotate: (degrees: number) => Promise<DAQRotateResponse>;

  /**
   * Execute specific number of stepper motor steps
   * @param numSteps - Number of steps to execute
   * @param direction - Direction (1 = clockwise, -1 = counter-clockwise)
   * @returns Promise resolving to step response with new position
   */
  step: (numSteps: number, direction?: 1 | -1) => Promise<DAQStepResponse>;

  /**
   * Return turntable to home position (0 degrees)
   * @returns Promise resolving to home response
   */
  home: () => Promise<DAQHomeResponse>;

  /**
   * Get DAQ status
   * @returns Promise resolving to DAQ status
   */
  getStatus: () => Promise<DAQStatusResponse>;

  /**
   * Register callback for DAQ initialization events
   * @param callback - Function to call when DAQ is initialized
   * @returns Cleanup function to remove the listener
   */
  onInitialized: (callback: () => void) => () => void;

  /**
   * Register callback for position change events
   * @param callback - Function to call with new position in degrees
   * @returns Cleanup function to remove the listener
   */
  onPositionChanged: (callback: (position: number) => void) => () => void;

  /**
   * Register callback for home events
   * @param callback - Function to call when turntable reaches home position
   * @returns Cleanup function to remove the listener
   */
  onHome: (callback: () => void) => () => void;

  /**
   * Register callback for DAQ errors
   * @param callback - Function to call with error messages
   * @returns Cleanup function to remove the listener
   */
  onError: (callback: (error: string) => void) => () => void;
}

/**
 * Database API
 */
export interface DatabaseAPI {
  experiments: {
    list: () => Promise<DatabaseResponse<ExperimentWithRelations[]>>;
    /** Each experiment's newest scan time, for the Experiments page's order. */
    latestScans: () => Promise<DatabaseResponse<ExperimentLatestScan[]>>;
    /** What attaching a file would change: the current file and scanned plants it leaves out. */
    checkAttachSwitch: (
      experimentId: string,
      accessionId: string
    ) => Promise<DatabaseResponse<AttachSwitchCheck>>;
    get: (id: string) => Promise<DatabaseResponse<ExperimentWithRelations>>;
    create: (
      data: ExperimentCreateData
    ) => Promise<DatabaseResponse<Experiment>>;
    update: (
      id: string,
      data: ExperimentUpdateData
    ) => Promise<DatabaseResponse<Experiment>>;
    delete: (id: string) => Promise<DatabaseResponse>;
    attachAccession: (
      experimentId: string,
      accessionId: string
    ) => Promise<DatabaseResponse<ExperimentWithRelations>>;
    linkGraviMetadata: (
      experimentId: string,
      waveNumber: number,
      accessionId: string
    ) => ReturnType<typeof linkGraviMetadata>;
    unlinkGraviMetadata: (
      experimentId: string,
      waveNumber: number
    ) => ReturnType<typeof unlinkGraviMetadata>;
    listGraviMetadata: (
      experimentId: string
    ) => ReturnType<typeof listGraviMetadata>;
  };
  /** CylinderScan waves and their dates (#407, #428). */
  cylinderWaves: {
    list: (
      experimentId: string
    ) => Promise<DatabaseResponse<CylinderWaveInfo[]>>;
    create: (
      input: CylinderWaveCreateInput
    ) => Promise<DatabaseResponse<CylinderWaveInfo>>;
    changeDates: (
      input: CylinderWaveDateChangeInput
    ) => Promise<DatabaseResponse<CylinderWaveInfo>>;
    /** Give a per-plant wave one set of dates for all its plants. */
    useSameDates: (
      input: CylinderWaveSameDatesInput
    ) => Promise<DatabaseResponse<null>>;
    /** Make a wave's dates per plant. */
    useDatesPerPlant: (
      input: CylinderWaveDatesPerPlantInput
    ) => Promise<DatabaseResponse<null>>;
  };
  /** An experiment's camera settings and their daily check (#483). */
  experimentCameraSettings: {
    /** The current settings, and whether this phenotyper confirmed them today. */
    status: (
      experimentId: string,
      phenotyperId: string
    ) => Promise<DatabaseResponse<ExperimentCameraSettingsStatus>>;
    /** Every saved setting, newest first. */
    history: (
      experimentId: string
    ) => Promise<DatabaseResponse<ExperimentCameraSettingsInfo[]>>;
    /** "Previous camera settings used in this experiment", most recently used first. */
    reference: (
      experimentId: string
    ) => Promise<DatabaseResponse<CameraSettingsReference[]>>;
    /** Confirm unchanged values, or save changed ones (a note is needed after the first). */
    confirm: (
      input: ConfirmCameraSettingsInput
    ) => Promise<DatabaseResponse<ExperimentCameraSettingsStatus>>;
  };
  /** The plants in a CylinderScan wave and their dates (#428). */
  cylinderPlants: {
    /** A wave's plants, most recently changed first. */
    list: (waveId: string) => Promise<DatabaseResponse<CylinderPlantInfo[]>>;
    setDates: (
      input: CylinderPlantDatesInput
    ) => Promise<DatabaseResponse<CylinderPlantInfo>>;
    useWaveDates: (
      input: CylinderPlantUseWaveDatesInput
    ) => Promise<DatabaseResponse<CylinderPlantInfo>>;
  };
  scans: {
    /**
     * List scans with optional filters
     * @param filters - Legacy simple filters OR paginated filters
     * @returns Array of scans (legacy) OR paginated response object
     */
    list: {
      // Paginated list of summaries: no image rows (summary: true)
      (
        filters: PaginatedScanFilters & { summary: true }
      ): Promise<DatabaseResponse<PaginatedScanSummariesResponse>>;
      // Overload 1: Paginated list (when page/pageSize provided)
      (
        filters: PaginatedScanFilters
      ): Promise<DatabaseResponse<PaginatedScansResponse>>;
      // Overload 2: Legacy list (simple array)
      (filters?: ScanFilters): Promise<DatabaseResponse<ScanWithRelations[]>>;
    };
    /** Export Scans: scan counts per experiment, without the scans (#436). */
    experimentCounts: (
      filter?: ScanFilter
    ) => Promise<DatabaseResponse<ExperimentScanCount[]>>;
    /** Export Scans: the local days one experiment has scans on, newest first. */
    experimentDays: (
      experimentId: string,
      filter?: ScanFilter
    ) => Promise<DatabaseResponse<ExperimentScanDay[]>>;
    /** Export Scans: one experiment's scans on one local day, newest first (#471);
     * day null lists every day's. */
    dayScans: (
      experimentId: string,
      day: string | null,
      filter?: ScanFilter
    ) => Promise<DatabaseResponse<ScanSummary[]>>;
    get: (id: string) => Promise<DatabaseResponse<ScanWithRelations>>;
    create: (data: ScanCreateData) => Promise<DatabaseResponse<Scan>>;
    checkDuplicate: (
      plantId: string,
      experimentId: string,
      waveNumber: number,
      plantAgeDays: number
    ) => Promise<DatabaseResponse<boolean>>;
    getRecent: (options?: {
      limit?: number;
      experimentId?: string;
    }) => Promise<DatabaseResponse<ScanWithRecentSummary[]>>;
    getFailedUploadCount: () => Promise<
      DatabaseResponse<{ failedCount: number }>
    >;
    /**
     * Soft delete a scan (sets deleted=true, does NOT delete images)
     * @param id - Scan ID to delete
     * @returns Promise resolving to delete result
     */
    delete: (id: string) => Promise<DatabaseResponse<Scan>>;
    /**
     * Upload a scan's images to Bloom remote storage
     * Uses credentials from ~/.bloom/.env (machine configuration)
     * @param scanId - Scan ID to upload
     * @returns Promise resolving to upload result with statistics
     */
    upload: (scanId: string) => Promise<DatabaseResponse<UploadResult>>;
    /**
     * Upload multiple scans' images to Bloom remote storage (batch)
     * Uses credentials from ~/.bloom/.env (machine configuration)
     * @param scanIds - Array of scan IDs to upload
     * @returns Promise resolving to array of upload results
     */
    uploadBatch: (
      scanIds: string[]
    ) => Promise<DatabaseResponse<UploadResult[]>>;
    /** How many scans, within these filters, have frames waiting to upload (#449). */
    pendingUploads: (
      filters?: ScanListFilters
    ) => Promise<DatabaseResponse<{ count: number }>>;
    /**
     * Start uploading every scan with frames waiting, within these filters, oldest
     * first (#449). Returns at once with how many; see onUploadAllProgress / onUploadAllDone.
     */
    uploadAll: (
      filters?: ScanListFilters
    ) => Promise<DatabaseResponse<{ total: number }>>;
    /** Stop Upload all after the scan in progress. */
    stopUploadAll: () => Promise<DatabaseResponse>;
    /** Whether Upload all is running, its progress, and how the last run ended. */
    uploadAllStatus: () => Promise<DatabaseResponse<UploadAllStatus>>;
    /** Forget the last run's result once it has been read. */
    dismissUploadAllResult: () => Promise<DatabaseResponse>;
    /** How a run ended. Returns a function that stops listening. */
    onUploadAllDone: (callback: (done: UploadAllDone) => void) => () => void;
    /** Progress after each scan of Upload all. Returns a function that stops listening. */
    onUploadAllProgress: (
      callback: (progress: UploadAllProgress) => void
    ) => () => void;
    /**
     * Export selected scans' files to a destination directory, preserving
     * each scan's relative path under the destination. Non-destructive:
     * files already present at the destination are skipped, not
     * overwritten. See `onExportProgress` for progress updates.
     */
    export: (
      scanIds: string[],
      destinationDir: string
    ) => Promise<DatabaseResponse<ScansExportData>>;
    /**
     * Subscribe to progress updates for an in-progress `export()` call.
     * Returns a cleanup function that MUST be called (e.g. on unmount) to
     * remove the underlying IPC listener.
     */
    onExportProgress: (
      callback: (progress: ScansExportProgress) => void
    ) => () => void;
  };
  phenotypers: {
    list: () => Promise<DatabaseResponse<Phenotyper[]>>;
    create: (
      data: PhenotyperCreateData
    ) => Promise<DatabaseResponse<Phenotyper>>;
  };
  scientists: {
    list: () => Promise<DatabaseResponse<Scientist[]>>;
    create: (data: ScientistCreateData) => Promise<DatabaseResponse<Scientist>>;
  };
  accessions: {
    list: () => Promise<DatabaseResponse<Accessions[]>>;
    createWithMappings: (
      accessionData: { name: string },
      /** `row`: the spreadsheet row, so a refusal can name it. */
      mappings: {
        plant_barcode: string;
        accession_name?: string;
        row?: number;
      }[]
    ) => Promise<DatabaseResponse<Accessions & { mappingCount: number }>>;
    getMappings: (
      accessionId: string
    ) => Promise<
      DatabaseResponse<
        { id: string; plant_barcode: string; accession_name: string }[]
      >
    >;
    update: (
      id: string,
      data: { name: string }
    ) => Promise<DatabaseResponse<Accessions>>;
    delete: (id: string) => Promise<DatabaseResponse<Accessions>>;
    updateMapping: (
      mappingId: string,
      data: { plant_barcode?: string; accession_name?: string }
    ) => Promise<
      DatabaseResponse<{
        id: string;
        plant_barcode: string;
        accession_name: string;
      }>
    >;
    /** Barcodes of this file already scanned (lowercase); their rows are locked. */
    scannedBarcodes: (
      accessionId: string
    ) => Promise<DatabaseResponse<string[]>>;
    getPlantBarcodes: (
      accessionId: string
    ) => Promise<DatabaseResponse<string[]>>;
    getAccessionNameByBarcode: (
      plantBarcode: string,
      experimentId: string
    ) => Promise<DatabaseResponse<string | null>>;
    /** Files with plants whose barcode or accession name contains the text. */
    search: (text: string) => Promise<DatabaseResponse<AccessionFileMatch[]>>;
  };
  images: {
    create: (data: ImageCreateData[]) => Promise<DatabaseResponse>;
  };
  /**
   * GraviScan data layer (add-graviscan-data-layer-and-events).
   * Each method's payload/result type is pulled directly from its
   * `src/main/database-handlers.ts` implementation via `ReturnType`/the
   * exported input interfaces, rather than hand-duplicated — the same
   * declared-vs-runtime-shape drift that shipped the original
   * `resetUsb()` bug (see GraviAPI above) is exactly what this avoids.
   */
  graviscans: {
    create: (
      data: Partial<GraviScanCreateInput> & Record<string, unknown>
    ) => ReturnType<typeof graviscansCreate>;
    getMaxWaveNumber: (
      experimentId: string
    ) => ReturnType<typeof graviscansGetMaxWaveNumber>;
    checkBarcodeUniqueInWave: (
      args: CheckBarcodeUniqueInWaveInput
    ) => ReturnType<typeof graviscansCheckBarcodeUniqueInWave>;
    updateGridTimestamps: (
      args: UpdateGridTimestampsInput
    ) => ReturnType<typeof graviscansUpdateGridTimestamps>;
    browseByExperiment: (
      args: BrowseByExperimentArgs
    ) => ReturnType<typeof graviscansBrowseByExperiment>;
    experimentDetail: (
      experimentId: string
    ) => ReturnType<typeof graviscansExperimentDetail>;
  };
  graviscanSessions: {
    create: (
      data: GraviScanSessionCreateInput
    ) => ReturnType<typeof graviscanSessionsCreate>;
    complete: (
      args: GraviScanSessionCompleteInput
    ) => ReturnType<typeof graviscanSessionsComplete>;
  };
  graviscanPlateAssignments: {
    list: (
      experimentId: string,
      scannerId: string,
      waveNumber?: number
    ) => ReturnType<typeof graviscanPlateAssignmentsList>;
    upsertMany: (
      experimentId: string,
      scannerId: string,
      assignments: PlateAssignmentUpsertInput[],
      waveNumber?: number
    ) => ReturnType<typeof graviscanPlateAssignmentsUpsertMany>;
  };
  graviPlateAccessions: {
    createWithSections: (
      accessionData: { name: string },
      plates: GraviPlateInput[]
    ) => ReturnType<typeof graviPlateAccessionsCreateWithSections>;
    list: (
      metadataFileId: string
    ) => ReturnType<typeof graviPlateAccessionsList>;
    listFiles: () => ReturnType<typeof graviPlateAccessionsListFiles>;
    delete: (
      metadataFileId: string
    ) => ReturnType<typeof graviPlateAccessionsDelete>;
  };
}

/**
 * Session State - persists across page navigation within a session
 */
export interface SessionState {
  phenotyperId: string | null;
  experimentId: string | null;
  waveNumber: number | null;
  plantAgeDays: number | null;
  accessionName: string | null;
}

/**
 * Session API - in-memory session state management
 */
export interface SessionAPI {
  /**
   * Get current session state
   * @returns Promise resolving to session state
   */
  get: () => Promise<SessionState>;

  /**
   * Update session state (partial update - merges with existing)
   * @param updates - Partial session state to merge
   * @returns Promise resolving to updated session state
   */
  set: (updates: Partial<SessionState>) => Promise<SessionState>;

  /**
   * Reset session state to initial values (all null)
   * @returns Promise resolving when reset is complete
   */
  reset: () => Promise<void>;

  /**
   * Register callback for idle session reset events
   * Fires when the session is automatically reset due to inactivity
   * @param callback - Function to call when idle reset occurs
   * @returns Cleanup function to remove the listener
   */
  onIdleReset: (callback: () => void) => () => void;

  /**
   * Check and consume the one-shot idle-reset flag. Returns true once after an
   * idle reset occurred while the renderer was navigated away from CaptureScan,
   * then false on all subsequent calls until the next idle reset.
   */
  checkIdleReset: () => Promise<boolean>;
}

/**
 * Machine Configuration API
 */
export interface ConfigAPI {
  /**
   * Get current machine configuration (unified - includes credentials)
   * @returns Promise resolving to unified config. The password is always
   * blank; hasCredentials is true when one is saved in .env
   */
  get: () => Promise<{
    config: MachineConfig; // Now includes credential fields
    hasCredentials: boolean;
    /** Set when .env exists but can't be read; config is then the defaults (#532) */
    loadError?: string;
  }>;

  /**
   * Save unified machine configuration
   * @param config - Unified configuration to save (includes credentials)
   * @returns Promise resolving to save result
   */
  set: (
    config: MachineConfig
  ) => Promise<{ success: boolean; errors?: ValidationResult['errors'] }>;

  /**
   * Test camera connection
   * @param ipAddress - Camera IP address to test
   * @returns Promise resolving to connection test result
   */
  testCamera: (
    ipAddress: string
  ) => Promise<{ success: boolean; error?: string }>;

  /**
   * Open native folder picker dialog
   * @returns Promise resolving to selected path or null if cancelled
   */
  browseDirectory: () => Promise<string | null>;

  /**
   * Check if configuration exists (for first-run detection)
   * @returns Promise resolving to whether config exists
   */
  exists: () => Promise<boolean>;

  /**
   * Get the configured scanner mode
   * @returns Promise resolving to the scanner mode ('cylinderscan', 'graviscan', or '' for unconfigured)
   */
  getMode: () => Promise<{ mode: string }>;

  /**
   * Boolean-only status of the GraviScan Slack webhook / libusb-recovery
   * env vars (#245). Never returns the webhook URL itself.
   */
  getGraviScanEnvStatus: () => Promise<{
    slackConfigured: boolean;
    libusbRecoveryEnabled: boolean;
  }>;

  /**
   * Fetch list of valid scanners from Bloom API
   * @param apiUrl - Bloom API URL
   * @param credentials - Bloom API credentials from form
   * @returns Promise resolving to scanner list or error
   */
  fetchScanners: (
    apiUrl: string,
    credentials: {
      bloom_scanner_username: string;
      bloom_scanner_password: string;
      bloom_anon_key: string;
    }
  ) => Promise<{
    success: boolean;
    scanners?: Scanner[];
    error?: string;
  }>;
}

/**
 * GraviScan API exposed to renderer
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface GraviAPI {
  // Scanner operations
  detectScanners: () => Promise<
    | { success: true; data: DetectScannersResult }
    | { success: false; error: string }
  >;
  getConfig: () => Promise<
    { success: true; data: GetConfigResult } | { success: false; error: string }
  >;
  saveConfig: (
    config: GraviConfigInput
  ) => Promise<
    | { success: true; data: SaveConfigResult }
    | { success: false; error: string }
  >;
  saveScannersToDB: (
    scanners: SaveScannersInput
  ) => Promise<
    | { success: true; data: SaveScannersToDBResult }
    | { success: false; error: string }
  >;
  /**
   * Disable a single scanner (per-row "Remove" action).
   * Sets enabled=false on the matching row and stops the worker.
   * Returns { ok: true } on success or { ok: false, error } on failure
   * (e.g., scanner_id not found).
   */
  disableScanner: (
    scannerId: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  getPlatformInfo: () => Promise<any>;
  validateScanners: (ids: string[]) => Promise<any>;
  validateConfig: () => Promise<any>;
  resetUsb: () => Promise<
    { success: true; data: ResetUsbResult } | { success: false; error: string }
  >;
  getScannerStatus: () => Promise<{
    success: boolean;
    scanners: ScannerStatusRow[];
    error?: string;
  }>;

  // Session operations
  startScan: (
    params: GraviStartScanParams
  ) => Promise<
    | { success: true; data: GraviStartOrCancelScanResult }
    | { success: false; error: string }
  >;
  getScanStatus: () => Promise<
    | { success: true; data: GetScanStatusResult }
    | { success: false; error: string }
  >;
  /** Whether a scan is starting or running (#584). */
  getScanActivity: () => Promise<
    | { success: true; data: { busy: boolean } }
    | { success: false; error: string }
  >;
  cancelScan: () => Promise<
    | { success: true; data: GraviStartOrCancelScanResult }
    | { success: false; error: string }
  >;
  retryScanner: (
    scannerId: string
  ) => Promise<{ success: true } | { success: false; error: string }>;

  // Image operations
  getOutputDir: () => Promise<
    | { success: true; data: GraviGetOutputDirResult }
    | { success: false; error: string }
  >;
  readScanImage: (
    filePath: string,
    opts?: { full?: boolean }
  ) => Promise<ReadScanImageResult>;
  uploadAllScans: () => Promise<
    | { success: true; data: UploadAllScansResult }
    | { success: false; error: string }
  >;
  downloadImages: (params: any) => Promise<any>;
  ensureDir: (
    dirPath?: string
  ) => Promise<{ success: boolean; error?: string }>;
  listScanFiles: (
    dirPath?: string
  ) => Promise<{ success: boolean; files: string[]; error?: string }>;
  /**
   * Parses an uploaded metadata spreadsheet in the main process (exceljs
   * has a require() call embedded in its own "browser" bundle that throws
   * in the renderer's sandbox — see excel-parser.ts).
   */
  parseExcelFile: (buffer: ArrayBuffer) => Promise<{
    success: boolean;
    data?: ParsedWorkbook;
    error?: string;
  }>;

  /**
   * Post-scan QR verification (Tier 4, issue #162). `waveNumber` is
   * OPTIONAL and appended last. No `scanOutputDir` parameter here — unlike
   * `verifyPlates()` itself (the main-process function this IPC channel
   * delegates to), the handler resolves the output directory internally.
   */
  verifyPlates: (
    plates: QRVerifyPlateInput[],
    experimentId: string,
    waveNumber?: number
  ) => Promise<QRVerifyPlatesResult>;

  // Event listeners (return cleanup functions)
  /** A scan started, failed to start, or ended; ask getScanActivity. */
  onScanActivityChanged: (callback: () => void) => () => void;
  onScanStarted: (callback: (event: any) => void) => () => void;
  onScanComplete: (callback: (event: any) => void) => () => void;
  onGridStart: (callback: (data: any) => void) => () => void;
  onGridComplete: (callback: (data: any) => void) => () => void;
  onCycleComplete: (callback: (data: any) => void) => () => void;
  onIntervalStart: (callback: (data: any) => void) => () => void;
  onIntervalWaiting: (callback: (data: any) => void) => () => void;
  onIntervalComplete: (callback: (data: any) => void) => () => void;
  onOvertime: (callback: (data: any) => void) => () => void;
  onCancelled: (callback: () => void) => () => void;
  onScanError: (callback: (data: any) => void) => () => void;
  onUploadProgress: (callback: (data: BoxBackupProgress) => void) => () => void;
  onDownloadProgress: (callback: (data: any) => void) => () => void;
  onWedgeDetected: (callback: (event: GraviWedgeEvent) => void) => () => void;
  onVerifyStarted: (callback: () => void) => () => void;
  onVerifyResult: (
    callback: (result: QRVerifyPlateResult) => void
  ) => () => void;
  onVerifyComplete: (
    callback: (data: {
      results: QRVerifyPlateResult[];
      swaps: QRVerifyPlatesResult['swaps'];
    }) => void
  ) => () => void;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Main Electron API exposed to renderer
 */
export interface ElectronAPI {
  python: PythonAPI;
  camera: CameraAPI;
  daq: DAQAPI;
  scanner: ScannerAPI;
  database: DatabaseAPI;
  config: ConfigAPI;
  session: SessionAPI;
  gravi: GraviAPI;
  /** The species list for new experiments, from Bloom. */
  species: SpeciesAPI;
  /**
   * Resolves once main.ts's startup sequence (database + GraviScan
   * handler registration) has reached a definitive outcome. E2E tests
   * should await this before making any IPC call — see preload.ts's
   * `waitUntilReady` doc comment for why `domcontentloaded` alone isn't
   * sufficient.
   */
  waitUntilReady: () => Promise<{ success: boolean; error?: string }>;
}

/**
 * Extend the global Window interface
 */
declare global {
  interface Window {
    electron: ElectronAPI;
  }
}
