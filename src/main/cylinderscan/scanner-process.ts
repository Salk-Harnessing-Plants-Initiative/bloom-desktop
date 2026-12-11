/**
 * Scanner Process Wrapper
 *
 * Manages communication with the Python backend for scanner operations.
 * Coordinates camera and DAQ for automated cylinder scanning.
 */

import { EventEmitter } from 'events';
import { PythonProcess } from '../python-process';
import { getDatabase } from '../database';
import * as fs from 'fs';
import type {
  ScannerSettings,
  ScanResult,
  ScannerStatus,
  ScanProgress,
} from '../../types/scanner';
import {
  markMetadataScanFailed,
  writeMetadataJson,
} from './scan-metadata-json';
import {
  plantAgeError,
  plantForScan,
  plantRowForScan,
} from '../cylinder-plant-scan';
import type { CylinderWaveDbLike } from '../cylinder-wave-db';
import type { ImageStatus } from '../../types/database';

/** A frame file Python saves: NNN.png, 1-indexed. */
const FRAME_FILE_PATTERN = /^\d+\.png$/;

/**
 * Marks the scan's metadata.json as a failed scan, if one was written, with the frame
 * files actually in the folder: Python's own count stays 0 if saving one frame fails,
 * and it may still be saving after a timeout. A failure to mark it is only logged:
 * users see the scan's own error.
 */
function markScanFailed(metadataDir: string | null, error: string): void {
  if (!metadataDir) return;
  try {
    const framesCaptured = fs
      .readdirSync(metadataDir)
      .filter((file) => FRAME_FILE_PATTERN.test(file)).length;
    markMetadataScanFailed(metadataDir, { error, framesCaptured });
  } catch (error) {
    console.error(
      "[Scanner] Couldn't mark metadata.json as a failed scan:",
      error instanceof Error ? error.message : 'Unknown error'
    );
  }
}

/** The scan's folder holds no frame images: an empty scan isn't saved (#532). */
class NoScanImagesError extends Error {
  constructor(folder: string) {
    super(`No images were found in ${folder}, so the scan was not saved.`);
  }
}

/**
 * Scanner process manager for coordinated scanning operations.
 *
 * Extends PythonProcess to provide scanner-specific functionality.
 */
export class ScannerProcess extends EventEmitter {
  private pythonProcess: PythonProcess;
  private currentSettings: ScannerSettings | null = null;
  private progressEvents: ScanProgress[] = [];

  constructor(pythonProcess: PythonProcess) {
    super();
    this.pythonProcess = pythonProcess;

    // Python reports each frame as it's taken.
    this.pythonProcess.on('progress', (progress: ScanProgress) => {
      this.emit('progress', progress);
    });

    // A picture of each frame, for the page to show during the scan.
    this.pythonProcess.on('frame', (dataUri: string) => {
      this.emit('frame', dataUri);
    });

    // Listen to our own progress events to collect them for database
    this.on('progress', (progress: ScanProgress) => {
      this.progressEvents.push(progress);
    });
  }

  /**
   * Initialize scanner with camera and DAQ settings.
   *
   * @param settings - Scanner configuration
   * @returns Promise resolving to initialization result
   */
  async initialize(
    settings: ScannerSettings
  ): Promise<{ success: boolean; initialized: boolean; error?: string }> {
    // Refuse a plant age that isn't the days since the plant's germination date,
    // before anything is captured (#407, #428).
    const ageError = settings.metadata
      ? await plantAgeError(
          getDatabase() as unknown as CylinderWaveDbLike,
          settings.metadata,
          new Date()
        )
      : null;
    if (ageError) {
      console.error('[Scanner] Refused to start:', ageError);
      // A scan() after this must not save under the previous plant's settings.
      this.currentSettings = null;
      return { success: false, initialized: false, error: ageError };
    }

    // Store settings for database persistence
    this.currentSettings = settings;

    const result = await this.pythonProcess.sendCommand({
      command: 'scanner',
      action: 'initialize',
      settings,
    });

    if (result.success) {
      this.emit('initialized', result);
    }

    return result;
  }

  /**
   * Cleanup scanner resources.
   *
   * @returns Promise resolving to cleanup result
   */
  async cleanup(): Promise<{ success: boolean; initialized: boolean }> {
    const result = await this.pythonProcess.sendCommand({
      command: 'scanner',
      action: 'cleanup',
    });

    if (result.success) {
      this.emit('cleanup', result);
    }

    return result;
  }

  /**
   * Perform a complete scan of the cylinder.
   *
   * This executes the full scanning workflow:
   * 1. Home turntable to 0°
   * 2. For each frame: rotate, trigger the camera
   * 3. Save the frames (the full turn ends at the start: no move after it)
   * 4. Save to database (if metadata provided)
   *
   * @returns Promise resolving to scan result (includes scan_id if saved to database)
   */
  async scan(): Promise<ScanResult> {
    // Reset progress events for new scan
    this.progressEvents = [];

    // Write metadata.json BEFORE scan command so metadata travels with images
    let metadataDir: string | null = null;
    if (this.currentSettings?.metadata && this.currentSettings?.output_path) {
      try {
        writeMetadataJson(
          this.currentSettings.output_path,
          this.currentSettings
        );
        metadataDir = this.currentSettings.output_path;
        console.log(
          '[Scanner] metadata.json written to:',
          this.currentSettings.output_path
        );
      } catch (error) {
        console.warn('[Scanner] Failed to write metadata.json:', error);
        // Do not abort scan — image capture is the primary operation
      }
    }

    let result: ScanResult;
    try {
      result = await this.pythonProcess.sendCommand({
        command: 'scanner',
        action: 'scan',
      });
    } catch (error) {
      // Python stopped, or the command timed out or failed: the scan didn't
      // complete and isn't saved to the database (#287).
      markScanFailed(
        metadataDir,
        error instanceof Error ? error.message : 'Unknown error'
      );
      throw error;
    }

    if (result.success) {
      // Save to database if metadata was provided
      if (this.currentSettings?.metadata) {
        try {
          const scanId = await this.saveScanToDatabase(result);
          result.scan_id = scanId;
          result.db_saved = true;
          console.log('[Scanner] Scan saved to database:', scanId);
        } catch (error) {
          // Report the failed save so the UI does not claim success (#392)
          const message =
            error instanceof Error ? error.message : 'Unknown error';
          result.db_saved = false;
          result.db_save_error = message;
          if (error instanceof NoScanImagesError) {
            // No frames on disk: the scan failed, and its metadata.json says so (#532)
            result.db_save_no_images = true;
            markScanFailed(metadataDir, message);
          }
          // Log the full error: Prisma's code/meta and the stack are what
          // diagnose a failed save on a station
          console.error('[Scanner] Failed to save scan to database:', error);
        }
      }

      this.emit('complete', result);
    } else {
      markScanFailed(metadataDir, result.error || 'Scan failed');
      if (result.error) this.emit('error', result.error);
    }

    return result;
  }

  /**
   * Get current scanner status.
   *
   * @returns Promise resolving to scanner status
   */
  async getStatus(): Promise<ScannerStatus> {
    return this.pythonProcess.sendCommand({
      command: 'scanner',
      action: 'status',
    });
  }

  /**
   * Register a callback for progress updates during scanning.
   *
   * Note: Progress events are emitted during scan execution.
   *
   * @param callback - Function called with progress updates
   */
  onProgress(callback: (progress: ScanProgress) => void): void {
    this.on('progress', callback);
  }

  /**
   * Register a callback for scan completion.
   *
   * @param callback - Function called when scan completes
   */
  onComplete(callback: (result: ScanResult) => void): void {
    this.on('complete', callback);
  }

  /**
   * Register a callback for scanner errors.
   *
   * @param callback - Function called on errors
   */
  onError(callback: (error: string) => void): void {
    this.on('error', callback);
  }

  /**
   * Save scan and images to database using nested create pattern.
   *
   * This method follows the pilot implementation pattern:
   * - Extracts metadata from current settings
   * - Maps progress events to image records
   * - Uses nested create for atomic transaction
   *
   * @param scanResult - Result from Python scan command
   * @returns Promise resolving to database scan ID
   * @private
   */
  private async saveScanToDatabase(scanResult: ScanResult): Promise<string> {
    if (!this.currentSettings?.metadata) {
      throw new Error('No metadata available for database save');
    }

    const metadata = this.currentSettings.metadata;
    const settings = this.currentSettings;

    console.log('[Scanner] Saving scan to database:', {
      metadata,
      frames: this.progressEvents.length,
      output_path: scanResult.output_path,
    });

    // Use relative scan path from metadata (set by CaptureScan)
    // Matches pilot behavior: Scan.path stores relative path (e.g., "2026-03-04/PLANT-001/uuid")
    const relativeScanPath = metadata.scan_path || scanResult.output_path;

    // Read actual image files from output directory
    // This is more reliable than progress events since files are guaranteed to exist
    const images: {
      frame_number: number;
      path: string;
      status: ImageStatus;
    }[] = [];
    if (fs.existsSync(scanResult.output_path)) {
      const files = fs
        .readdirSync(scanResult.output_path)
        .filter((f) => f.endsWith('.png') || f.endsWith('.jpg'))
        .sort(); // Sort to ensure correct order

      for (const file of files) {
        // Store relative image path (e.g., "2026-03-04/PLANT-001/uuid/001.png")
        // Matches pilot behavior: scanner.ts line 89
        const imagePath = `${relativeScanPath}/${file}`;
        // Extract frame number from filename (e.g., "001.png" -> 1)
        // Pilot-compatible naming: NNN.png where NNN is 1-indexed
        // Reference: pilot pylon.py:62 uses f'{i + 1:03d}.png'
        const frameMatch = file.match(/^(\d+)\.png$/);
        if (frameMatch) {
          const frameNumber = parseInt(frameMatch[1], 10);
          images.push({
            frame_number: frameNumber, // Already 1-indexed (pilot compatible)
            path: imagePath,
            status: 'pending',
          });
        }
      }
    }

    if (images.length === 0) {
      throw new NoScanImagesError(scanResult.output_path);
    }

    // Get camera settings for database record
    const cameraSettings = settings.camera;

    // Create scan with nested images using Prisma nested create pattern (pilot pattern)
    const prisma = getDatabase();
    // The scan is saved under its plant: the plant's row is created from its wave's
    // dates at its first scan, in the same transaction.
    const found = await plantForScan(
      prisma as unknown as CylinderWaveDbLike,
      metadata.experiment_id,
      metadata.wave_number,
      metadata.plant_id
    );
    const newScan = await prisma.$transaction(async (tx) => {
      const plant = found
        ? await plantRowForScan(
            tx as unknown as Parameters<typeof plantRowForScan>[0],
            found,
            metadata.plant_id,
            metadata.phenotyper_id
          )
        : null;
      return tx.scan.create({
        data: {
          // Metadata fields
          experiment_id: metadata.experiment_id,
          phenotyper_id: metadata.phenotyper_id,
          scanner_name: metadata.scanner_name,
          plant_id: metadata.plant_id,
          accession_name: metadata.accession_name,
          plant_age_days: metadata.plant_age_days,
          wave_number: metadata.wave_number,
          cylinder_plant_id: plant?.id ?? null,

          // Scan parameters — store relative path (pilot compatible)
          path: relativeScanPath,
          num_frames: scanResult.frames_captured,
          exposure_time: cameraSettings.exposure_time,
          gain: cameraSettings.gain,
          brightness: 0, // Unsupported on acA2000-50gm; identity default for metadata compat
          contrast: 0,
          gamma: cameraSettings.gamma ?? 1,
          seconds_per_rot: settings.daq.seconds_per_rot,

          // Nested image creation (atomic transaction)
          images: {
            create: images,
          },
        },
      });
    });

    console.log('[Scanner] Successfully saved scan to database:', {
      scan_id: newScan.id,
      image_count: images.length,
    });

    return newScan.id;
  }
}
