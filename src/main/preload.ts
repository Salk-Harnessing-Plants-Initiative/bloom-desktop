/**
 * Preload script - Electron context bridge
 *
 * This script runs in a privileged context and exposes a safe API
 * to the renderer process via contextBridge.
 */

import { contextBridge, ipcRenderer } from 'electron';
/* eslint-disable import/no-unresolved */
import {
  PythonAPI,
  CameraAPI,
  DAQAPI,
  DatabaseAPI,
  ConfigAPI,
  GraviAPI,
} from '../types/electron';
/* eslint-enable import/no-unresolved */
// eslint-disable-next-line import/no-unresolved
import type { MachineConfig } from './config-store';
import type { SpeciesAPI } from '../types/species';
import type { ConfirmCameraSettingsInput } from '../types/experiment-camera-settings';
import type { ScanFilter } from '../types/scan-groups';
// eslint-disable-next-line import/no-unresolved
import { CameraSettings, CapturedImage } from '../types/camera';
// eslint-disable-next-line import/no-unresolved
import { DAQSettings } from '../types/daq';
// eslint-disable-next-line import/no-unresolved
import {
  ScannerAPI,
  ScannerSettings,
  ScanProgress,
  ScanResult,
} from '../types/scanner';
// eslint-disable-next-line import/no-unresolved
import type {
  ExperimentCreateData,
  ExperimentUpdateData,
  ScanCreateData,
  PhenotyperCreateData,
  ScientistCreateData,
  ImageCreateData,
  ScanFilters,
  PaginatedScanFilters,
  ScansExportProgress,
} from '../types/database';
import type {
  ScanListFilters,
  UploadAllDone,
  UploadAllProgress,
} from '../types/upload-all';
// eslint-disable-next-line import/no-unresolved
import type { GraviWedgeEvent } from '../types/graviscan';
import type {
  CylinderWaveCreateInput,
  CylinderWaveDateChangeInput,
  CylinderPlantDatesInput,
  CylinderPlantUseWaveDatesInput,
  CylinderWaveSameDatesInput,
  CylinderWaveDatesPerPlantInput,
} from '../types/cylinder-wave';

/**
 * Python backend API exposed to renderer
 */
const pythonAPI: PythonAPI = {
  sendCommand: (command: object) =>
    ipcRenderer.invoke('python:send-command', command),
  getVersion: () => ipcRenderer.invoke('python:get-version'),
  checkHardware: () => ipcRenderer.invoke('python:check-hardware'),
  restart: () => ipcRenderer.invoke('python:restart'),
  onStatus: (callback: (status: string) => void) => {
    const listener = (_event: unknown, status: string) => callback(status);
    ipcRenderer.on('python:status', listener);
    return () => ipcRenderer.removeListener('python:status', listener);
  },
  onError: (callback: (error: string) => void) => {
    const listener = (_event: unknown, error: string) => callback(error);
    ipcRenderer.on('python:error', listener);
    return () => ipcRenderer.removeListener('python:error', listener);
  },
};

/**
 * Camera API exposed to renderer
 */
const cameraAPI: CameraAPI = {
  connect: (settings: CameraSettings) =>
    ipcRenderer.invoke('camera:connect', settings),
  disconnect: () => ipcRenderer.invoke('camera:disconnect'),
  configure: (settings: Partial<CameraSettings>) =>
    ipcRenderer.invoke('camera:configure', settings),
  capture: (settings?: Partial<CameraSettings>) =>
    ipcRenderer.invoke('camera:capture', settings),
  getStatus: () => ipcRenderer.invoke('camera:get-status'),
  getSettings: () => ipcRenderer.invoke('camera:get-settings'),
  onTrigger: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('camera:trigger', listener);
    return () => ipcRenderer.removeListener('camera:trigger', listener);
  },
  onImageCaptured: (callback: (image: CapturedImage) => void) => {
    const listener = (_event: unknown, image: CapturedImage) => callback(image);
    ipcRenderer.on('camera:image-captured', listener);
    return () => ipcRenderer.removeListener('camera:image-captured', listener);
  },
  startStream: (settings?: Partial<CameraSettings>) =>
    ipcRenderer.invoke('camera:start-stream', settings),
  stopStream: () => ipcRenderer.invoke('camera:stop-stream'),
  onFrame: (callback: (image: CapturedImage) => void) => {
    const listener = (_event: unknown, image: CapturedImage) => callback(image);
    ipcRenderer.on('camera:frame', listener);
    // Return cleanup function to remove listener
    return () => ipcRenderer.removeListener('camera:frame', listener);
  },
  detectCameras: () => ipcRenderer.invoke('camera:detect-cameras'),
};

/**
 * DAQ API exposed to renderer
 */
const daqAPI: DAQAPI = {
  initialize: (settings: DAQSettings) =>
    ipcRenderer.invoke('daq:initialize', settings),
  cleanup: () => ipcRenderer.invoke('daq:cleanup'),
  rotate: (degrees: number) => ipcRenderer.invoke('daq:rotate', degrees),
  step: (numSteps: number, direction?: 1 | -1) =>
    ipcRenderer.invoke('daq:step', numSteps, direction),
  home: () => ipcRenderer.invoke('daq:home'),
  getStatus: () => ipcRenderer.invoke('daq:get-status'),
  onInitialized: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('daq:initialized', listener);
    return () => ipcRenderer.removeListener('daq:initialized', listener);
  },
  onPositionChanged: (callback: (position: number) => void) => {
    const listener = (_event: unknown, data: { position: number }) =>
      callback(data.position);
    ipcRenderer.on('daq:position-changed', listener);
    return () => ipcRenderer.removeListener('daq:position-changed', listener);
  },
  onHome: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('daq:home', listener);
    return () => ipcRenderer.removeListener('daq:home', listener);
  },
  onError: (callback: (error: string) => void) => {
    const listener = (_event: unknown, error: string) => callback(error);
    ipcRenderer.on('daq:error', listener);
    return () => ipcRenderer.removeListener('daq:error', listener);
  },
};

/**
 * Scanner API exposed to renderer
 */
const scannerAPI: ScannerAPI = {
  initialize: (settings: ScannerSettings) =>
    ipcRenderer.invoke('scanner:initialize', settings),
  cleanup: () => ipcRenderer.invoke('scanner:cleanup'),
  scan: () => ipcRenderer.invoke('scanner:scan'),
  getStatus: () => ipcRenderer.invoke('scanner:get-status'),
  /**
   * Get the current scanner identity (name).
   *
   * Returns the scanner's configured name from runtime state.
   * Returns empty string if scanner not configured.
   *
   * @returns {Promise<string>} Scanner name
   */
  getScannerId: () => ipcRenderer.invoke('scanner:get-scanner-id'),
  onProgress: (callback: (progress: ScanProgress) => void) => {
    const listener = (_event: unknown, progress: ScanProgress) =>
      callback(progress);
    ipcRenderer.on('scanner:progress', listener);
    // Return cleanup function to remove listener
    return () => ipcRenderer.removeListener('scanner:progress', listener);
  },
  onFrame: (callback: (dataUri: string) => void) => {
    const listener = (_event: unknown, dataUri: string) => callback(dataUri);
    ipcRenderer.on('scanner:frame', listener);
    return () => ipcRenderer.removeListener('scanner:frame', listener);
  },
  onComplete: (callback: (result: ScanResult) => void) => {
    const listener = (_event: unknown, result: ScanResult) => callback(result);
    ipcRenderer.on('scanner:complete', listener);
    // Return cleanup function to remove listener
    return () => ipcRenderer.removeListener('scanner:complete', listener);
  },
  onError: (callback: (error: string) => void) => {
    const listener = (_event: unknown, error: string) => callback(error);
    ipcRenderer.on('scanner:error', listener);
    // Return cleanup function to remove listener
    return () => ipcRenderer.removeListener('scanner:error', listener);
  },
};

/**
 * Database API exposed to renderer
 */
const databaseAPI: DatabaseAPI = {
  experiments: {
    list: () => ipcRenderer.invoke('db:experiments:list'),
    /** Each experiment's newest scan time, for the Experiments page's order. */
    latestScans: () => ipcRenderer.invoke('db:experiments:latestScans'),
    get: (id: string) => ipcRenderer.invoke('db:experiments:get', id),
    create: (data: ExperimentCreateData) =>
      ipcRenderer.invoke('db:experiments:create', data),
    update: (id: string, data: ExperimentUpdateData) =>
      ipcRenderer.invoke('db:experiments:update', id, data),
    delete: (id: string) => ipcRenderer.invoke('db:experiments:delete', id),
    /** What attaching a file would change: the current file and scanned plants it leaves out. */
    checkAttachSwitch: (experimentId: string, accessionId: string) =>
      ipcRenderer.invoke(
        'db:experiments:checkAttachSwitch',
        experimentId,
        accessionId
      ),
    attachAccession: (experimentId: string, accessionId: string) =>
      ipcRenderer.invoke(
        'db:experiments:attachAccession',
        experimentId,
        accessionId
      ),
    linkGraviMetadata: (
      experimentId: string,
      waveNumber: number,
      accessionId: string
    ) =>
      ipcRenderer.invoke(
        'db:experiments:linkGraviMetadata',
        experimentId,
        waveNumber,
        accessionId
      ),
    unlinkGraviMetadata: (experimentId: string, waveNumber: number) =>
      ipcRenderer.invoke(
        'db:experiments:unlinkGraviMetadata',
        experimentId,
        waveNumber
      ),
    listGraviMetadata: (experimentId: string) =>
      ipcRenderer.invoke('db:experiments:listGraviMetadata', experimentId),
  },
  cylinderWaves: {
    list: (experimentId: string) =>
      ipcRenderer.invoke('db:cylinderWaves:list', experimentId),
    create: (input: CylinderWaveCreateInput) =>
      ipcRenderer.invoke('db:cylinderWaves:create', input),
    changeDates: (input: CylinderWaveDateChangeInput) =>
      ipcRenderer.invoke('db:cylinderWaves:changeDates', input),
    useSameDates: (input: CylinderWaveSameDatesInput) =>
      ipcRenderer.invoke('db:cylinderWaves:useSameDates', input),
    useDatesPerPlant: (input: CylinderWaveDatesPerPlantInput) =>
      ipcRenderer.invoke('db:cylinderWaves:useDatesPerPlant', input),
  },
  experimentCameraSettings: {
    status: (experimentId: string, phenotyperId: string) =>
      ipcRenderer.invoke(
        'db:experimentCameraSettings:status',
        experimentId,
        phenotyperId
      ),
    history: (experimentId: string) =>
      ipcRenderer.invoke('db:experimentCameraSettings:history', experimentId),
    reference: (experimentId: string) =>
      ipcRenderer.invoke('db:experimentCameraSettings:reference', experimentId),
    confirm: (input: ConfirmCameraSettingsInput) =>
      ipcRenderer.invoke('db:experimentCameraSettings:confirm', input),
  },
  cylinderPlants: {
    list: (waveId: string) =>
      ipcRenderer.invoke('db:cylinderPlants:list', waveId),
    setDates: (input: CylinderPlantDatesInput) =>
      ipcRenderer.invoke('db:cylinderPlants:setDates', input),
    useWaveDates: (input: CylinderPlantUseWaveDatesInput) =>
      ipcRenderer.invoke('db:cylinderPlants:useWaveDates', input),
  },
  scans: {
    list: (filters?: ScanFilters | PaginatedScanFilters) =>
      ipcRenderer.invoke('db:scans:list', filters),
    /** Export Scans: scan counts per experiment, without the scans (#436). */
    experimentCounts: (filter?: ScanFilter) =>
      ipcRenderer.invoke('db:scans:experimentCounts', filter),
    /** Export Scans: the days one experiment has scans on, with counts. */
    experimentDays: (experimentId: string, filter?: ScanFilter) =>
      ipcRenderer.invoke('db:scans:experimentDays', experimentId, filter),
    /** Export Scans: one experiment's scans on one local day (null: every day). */
    dayScans: (experimentId: string, day: string | null, filter?: ScanFilter) =>
      ipcRenderer.invoke('db:scans:dayScans', experimentId, day, filter),
    get: (id: string) => ipcRenderer.invoke('db:scans:get', id),
    create: (data: ScanCreateData) =>
      ipcRenderer.invoke('db:scans:create', data),
    checkDuplicate: (
      plantId: string,
      experimentId: string,
      waveNumber: number,
      plantAgeDays: number
    ) =>
      ipcRenderer.invoke(
        'db:scans:checkDuplicate',
        plantId,
        experimentId,
        waveNumber,
        plantAgeDays
      ),
    getRecent: (options?: { limit?: number; experimentId?: string }) =>
      ipcRenderer.invoke('db:scans:getRecent', options),
    getFailedUploadCount: () =>
      ipcRenderer.invoke('db:scans:getFailedUploadCount'),
    delete: (id: string) => ipcRenderer.invoke('db:scans:delete', id),
    upload: (scanId: string) => ipcRenderer.invoke('db:scans:upload', scanId),
    uploadBatch: (scanIds: string[]) =>
      ipcRenderer.invoke('db:scans:uploadBatch', scanIds),
    pendingUploads: (filters?: ScanListFilters) =>
      ipcRenderer.invoke('db:scans:pendingUploads', filters),
    uploadAll: (filters?: ScanListFilters) =>
      ipcRenderer.invoke('db:scans:uploadAll', filters),
    stopUploadAll: () => ipcRenderer.invoke('db:scans:stopUploadAll'),
    uploadAllStatus: () => ipcRenderer.invoke('db:scans:uploadAllStatus'),
    dismissUploadAllResult: () =>
      ipcRenderer.invoke('db:scans:dismissUploadAllResult'),
    onUploadAllDone: (callback: (done: UploadAllDone) => void) => {
      const listener = (_event: unknown, done: UploadAllDone) => callback(done);
      ipcRenderer.on('db:scans:upload-all-done', listener);
      return () =>
        ipcRenderer.removeListener('db:scans:upload-all-done', listener);
    },
    onUploadAllProgress: (callback: (progress: UploadAllProgress) => void) => {
      const listener = (_event: unknown, progress: UploadAllProgress) =>
        callback(progress);
      ipcRenderer.on('db:scans:upload-all-progress', listener);
      return () =>
        ipcRenderer.removeListener('db:scans:upload-all-progress', listener);
    },
    export: (scanIds: string[], destinationDir: string) =>
      ipcRenderer.invoke('db:scans:export', { scanIds, destinationDir }),
    onExportProgress: (callback: (progress: ScansExportProgress) => void) => {
      const listener = (_event: unknown, progress: ScansExportProgress) =>
        callback(progress);
      ipcRenderer.on('db:scans:export-progress', listener);
      return () =>
        ipcRenderer.removeListener('db:scans:export-progress', listener);
    },
  },
  phenotypers: {
    list: () => ipcRenderer.invoke('db:phenotypers:list'),
    create: (data: PhenotyperCreateData) =>
      ipcRenderer.invoke('db:phenotypers:create', data),
  },
  scientists: {
    list: () => ipcRenderer.invoke('db:scientists:list'),
    create: (data: ScientistCreateData) =>
      ipcRenderer.invoke('db:scientists:create', data),
  },
  accessions: {
    list: () => ipcRenderer.invoke('db:accessions:list'),
    createWithMappings: (
      accessionData: { name: string },
      /** `row`: the spreadsheet row, so a refusal can name it. */
      mappings: {
        plant_barcode: string;
        accession_name?: string;
        row?: number;
      }[]
    ) =>
      ipcRenderer.invoke(
        'db:accessions:createWithMappings',
        accessionData,
        mappings
      ),
    getMappings: (accessionId: string) =>
      ipcRenderer.invoke('db:accessions:getMappings', accessionId),
    update: (id: string, data: { name: string }) =>
      ipcRenderer.invoke('db:accessions:update', id, data),
    delete: (id: string) => ipcRenderer.invoke('db:accessions:delete', id),
    updateMapping: (
      mappingId: string,
      data: { plant_barcode?: string; accession_name?: string }
    ) => ipcRenderer.invoke('db:accessions:updateMapping', mappingId, data),
    /** Barcodes of this file already scanned (lowercase); their rows are locked. */
    scannedBarcodes: (accessionId: string) =>
      ipcRenderer.invoke('db:accessions:scannedBarcodes', accessionId),
    getPlantBarcodes: (accessionId: string) =>
      ipcRenderer.invoke('db:accessions:getPlantBarcodes', accessionId),
    getAccessionNameByBarcode: (plantBarcode: string, experimentId: string) =>
      ipcRenderer.invoke(
        'db:accessions:getAccessionNameByBarcode',
        plantBarcode,
        experimentId
      ),
    /** Accessions page: files with plants whose barcode or accession name matches. */
    search: (text: string) => ipcRenderer.invoke('db:accessions:search', text),
  },
  images: {
    create: (data: ImageCreateData[]) =>
      ipcRenderer.invoke('db:images:create', data),
  },
  // GraviScan data layer (add-graviscan-data-layer-and-events).
  /* eslint-disable @typescript-eslint/no-explicit-any */
  graviscans: {
    create: (data: any) => ipcRenderer.invoke('db:graviscans:create', data),
    getMaxWaveNumber: (experimentId: string) =>
      ipcRenderer.invoke('db:graviscans:getMaxWaveNumber', experimentId),
    checkBarcodeUniqueInWave: (args: any) =>
      ipcRenderer.invoke('db:graviscans:checkBarcodeUniqueInWave', args),
    updateGridTimestamps: (args: any) =>
      ipcRenderer.invoke('db:graviscans:updateGridTimestamps', args),
    browseByExperiment: (args: any) =>
      ipcRenderer.invoke('db:graviscans:browseByExperiment', args),
    experimentDetail: (experimentId: string) =>
      ipcRenderer.invoke('db:graviscans:experimentDetail', experimentId),
  },
  graviscanSessions: {
    create: (data: any) =>
      ipcRenderer.invoke('db:graviscanSessions:create', data),
    complete: (args: any) =>
      ipcRenderer.invoke('db:graviscanSessions:complete', args),
  },
  graviscanPlateAssignments: {
    list: (experimentId: string, scannerId: string, waveNumber?: number) =>
      ipcRenderer.invoke(
        'db:graviscanPlateAssignments:list',
        experimentId,
        scannerId,
        waveNumber
      ),
    upsertMany: (
      experimentId: string,
      scannerId: string,
      assignments: any,
      waveNumber?: number
    ) =>
      ipcRenderer.invoke(
        'db:graviscanPlateAssignments:upsertMany',
        experimentId,
        scannerId,
        assignments,
        waveNumber
      ),
  },
  graviPlateAccessions: {
    createWithSections: (accessionData: any, plates: any) =>
      ipcRenderer.invoke(
        'db:graviPlateAccessions:createWithSections',
        accessionData,
        plates
      ),
    list: (metadataFileId: string) =>
      ipcRenderer.invoke('db:graviPlateAccessions:list', metadataFileId),
    listFiles: () => ipcRenderer.invoke('db:graviPlateAccessions:listFiles'),
    delete: (metadataFileId: string) =>
      ipcRenderer.invoke('db:graviPlateAccessions:delete', metadataFileId),
  },
  /* eslint-enable @typescript-eslint/no-explicit-any */
};

/**
 * Config API exposed to renderer
 */
const configAPI: ConfigAPI = {
  get: () => ipcRenderer.invoke('config:get'),
  set: (config: MachineConfig) => ipcRenderer.invoke('config:set', config),
  testCamera: (ipAddress: string) =>
    ipcRenderer.invoke('config:test-camera', ipAddress),
  browseDirectory: () => ipcRenderer.invoke('config:browse-directory'),
  exists: () => ipcRenderer.invoke('config:exists'),
  getMode: () => ipcRenderer.invoke('config:get-mode'),
  getGraviScanEnvStatus: () =>
    ipcRenderer.invoke('config:get-graviscan-env-status'),
  fetchScanners: (
    apiUrl: string,
    credentials: {
      bloom_scanner_username: string;
      bloom_scanner_password: string;
      bloom_anon_key: string;
    }
  ) => ipcRenderer.invoke('config:fetch-scanners', apiUrl, credentials),
};

/**
 * Session API exposed to renderer
 * Manages in-memory session state that persists across page navigation
 */
const sessionAPI = {
  get: () => ipcRenderer.invoke('session:get'),
  set: (updates: {
    phenotyperId?: string | null;
    experimentId?: string | null;
    waveNumber?: number | null;
    plantAgeDays?: number | null;
    accessionName?: string | null;
  }) => ipcRenderer.invoke('session:set', updates),
  reset: () => ipcRenderer.invoke('session:reset'),
  onIdleReset: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('session:idle-reset', listener);
    return () => ipcRenderer.removeListener('session:idle-reset', listener);
  },
  checkIdleReset: () => ipcRenderer.invoke('session:check-idle-reset'),
};

/**
 * GraviScan API exposed to renderer
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const graviAPI: GraviAPI = {
  // Scanner operations
  detectScanners: () => ipcRenderer.invoke('graviscan:detect-scanners'),
  getConfig: () => ipcRenderer.invoke('graviscan:get-config'),
  saveConfig: (config: any) =>
    ipcRenderer.invoke('graviscan:save-config', config),
  saveScannersToDB: (scanners: any) =>
    ipcRenderer.invoke('graviscan:save-scanners-db', scanners),
  /** Disable a single scanner (per-row "Remove"). Sets enabled=false on
   * the row and stops the worker. */
  disableScanner: (scannerId: string) =>
    ipcRenderer.invoke('graviscan:disable-scanner', scannerId) as Promise<
      { ok: true } | { ok: false; error: string }
    >,
  getPlatformInfo: () => ipcRenderer.invoke('graviscan:platform-info'),
  validateScanners: (ids: string[]) =>
    ipcRenderer.invoke('graviscan:validate-scanners', ids),
  validateConfig: () => ipcRenderer.invoke('graviscan:validate-config'),
  resetUsb: () => ipcRenderer.invoke('graviscan:reset-usb'),
  getScannerStatus: () => ipcRenderer.invoke('graviscan:get-scanner-status'),

  // Session operations
  startScan: (params: any) =>
    ipcRenderer.invoke('graviscan:start-scan', params),
  getScanStatus: () => ipcRenderer.invoke('graviscan:get-scan-status'),
  getScanActivity: () => ipcRenderer.invoke('graviscan:get-scan-activity'),
  cancelScan: () => ipcRenderer.invoke('graviscan:cancel-scan'),
  retryScanner: (scannerId: string) =>
    ipcRenderer.invoke('graviscan:retry-scanner', scannerId),

  // Image operations
  getOutputDir: () => ipcRenderer.invoke('graviscan:get-output-dir'),
  readScanImage: (filePath: string, opts?: any) =>
    ipcRenderer.invoke('graviscan:read-scan-image', filePath, opts),
  uploadAllScans: () => ipcRenderer.invoke('graviscan:upload-all-scans'),
  downloadImages: (params: any) =>
    ipcRenderer.invoke('graviscan:download-images', params),
  ensureDir: (dirPath?: string) =>
    ipcRenderer.invoke('graviscan:ensure-dir', dirPath),
  listScanFiles: (dirPath?: string) =>
    ipcRenderer.invoke('graviscan:list-scan-files', dirPath),
  parseExcelFile: (buffer: ArrayBuffer) =>
    ipcRenderer.invoke('graviscan:parse-excel-file', buffer),

  // Post-scan QR verification (Tier 4, issue #162). No scanOutputDir
  // parameter here — unlike verifyPlates() itself (the main-process
  // function), the IPC handler resolves the output directory internally
  // via imageHandlers.getOutputDir(), the same way it always has.
  verifyPlates: (plates: any, experimentId: string, waveNumber?: number) =>
    ipcRenderer.invoke(
      'graviscan:verify-plates',
      plates,
      experimentId,
      waveNumber
    ),

  // Event listeners with cleanup functions
  onScanActivityChanged: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('graviscan:scan-activity-changed', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:scan-activity-changed', listener);
  },
  onScanStarted: (callback: (event: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:scan-started', listener);
    return () => ipcRenderer.removeListener('graviscan:scan-started', listener);
  },
  onScanComplete: (callback: (event: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:scan-complete', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:scan-complete', listener);
  },
  onGridStart: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:grid-start', listener);
    return () => ipcRenderer.removeListener('graviscan:grid-start', listener);
  },
  onGridComplete: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:grid-complete', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:grid-complete', listener);
  },
  onCycleComplete: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:cycle-complete', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:cycle-complete', listener);
  },
  onIntervalStart: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:interval-start', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:interval-start', listener);
  },
  onIntervalWaiting: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:interval-waiting', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:interval-waiting', listener);
  },
  onIntervalComplete: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:interval-complete', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:interval-complete', listener);
  },
  onOvertime: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:overtime', listener);
    return () => ipcRenderer.removeListener('graviscan:overtime', listener);
  },
  onCancelled: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('graviscan:cancelled', listener);
    return () => ipcRenderer.removeListener('graviscan:cancelled', listener);
  },
  onScanError: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:scan-error', listener);
    return () => ipcRenderer.removeListener('graviscan:scan-error', listener);
  },
  onUploadProgress: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:upload-progress', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:upload-progress', listener);
  },
  onDownloadProgress: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:download-progress', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:download-progress', listener);
  },
  onWedgeDetected: (callback: (event: GraviWedgeEvent) => void) => {
    const listener = (_event: unknown, data: GraviWedgeEvent) => callback(data);
    ipcRenderer.on('graviscan:wedge-detected', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:wedge-detected', listener);
  },
  onVerifyStarted: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('graviscan:verify-started', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:verify-started', listener);
  },
  onVerifyResult: (callback: (result: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:verify-result', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:verify-result', listener);
  },
  onVerifyComplete: (callback: (data: any) => void) => {
    const listener = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('graviscan:verify-complete', listener);
    return () =>
      ipcRenderer.removeListener('graviscan:verify-complete', listener);
  },
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Resolves once the main process's startup sequence (database + GraviScan
 * handler registration) has reached a definitive outcome. Renderer code
 * doesn't need this (real app usage tolerates the brief window where
 * IPC calls would fail — there's no user interaction that fast), but
 * E2E tests launching a fresh Electron instance per spec DO race it:
 * `window.waitForLoadState('domcontentloaded')` alone only waits for the
 * renderer's HTML, not for the main process's async handler registration
 * to finish. Awaiting this first closes that race.
 */
const waitUntilReady = () =>
  ipcRenderer.invoke('app:wait-until-ready') as Promise<{
    success: boolean;
    error?: string;
  }>;

const speciesAPI: SpeciesAPI = {
  list: () => ipcRenderer.invoke('species:list'),
  refresh: () => ipcRenderer.invoke('species:refresh'),
  openAddPage: () => ipcRenderer.invoke('species:openAddPage'),
  add: (name: string) => ipcRenderer.invoke('species:add', name),
  remove: (name: string) => ipcRenderer.invoke('species:remove', name),
};

/**
 * Expose electron API to renderer process
 */
contextBridge.exposeInMainWorld('electron', {
  python: pythonAPI,
  camera: cameraAPI,
  daq: daqAPI,
  scanner: scannerAPI,
  database: databaseAPI,
  config: configAPI,
  session: sessionAPI,
  gravi: graviAPI,
  species: speciesAPI,
  waitUntilReady,
});
