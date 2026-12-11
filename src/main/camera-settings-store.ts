/**
 * The camera settings last applied on Camera Settings, kept across restarts in
 * ~/.bloom/camera-settings.json (#440). Only exposure, gain and gamma are kept: the
 * camera IP comes from Machine Configuration, and frames and rotation from .env.
 */

import { constants as fsConstants, promises as fs } from 'fs';
import * as path from 'path';
import {
  cameraSettingsErrors,
  CAMERA_SETTINGS_SAVE_ERRORS,
  type CameraSettings,
  type CameraSettingsLoadError,
  type CameraSettingsSaveErrorCode,
  type CameraSettingsSource,
  type CameraSettingsWithSource,
} from '../types/camera';

/** The file's name, in the station's ~/.bloom folder. */
export const CAMERA_SETTINGS_FILE = 'camera-settings.json';

export type SavedCameraSettings = Required<
  Pick<CameraSettings, 'exposure_time' | 'gain' | 'gamma'>
>;

/** The saved settings in `raw`, or null when anything is missing or out of range. */
export function parseSavedCameraSettings(
  raw: unknown
): SavedCameraSettings | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { exposure_time, gain, gamma } = raw as Record<string, unknown>;
  // The same limits as the form (CAMERA_SETTING_LIMITS); gain must be whole.
  const errors = cameraSettingsErrors({
    exposure_time: exposure_time as number,
    gain: gain as number,
    gamma: gamma as number,
  });
  if (Object.keys(errors).length > 0) return null;
  return {
    exposure_time: exposure_time as number,
    gain: gain as number,
    gamma: gamma as number,
  };
}

/**
 * What reading the file found: settings: null with no error when there is no file
 * (settings never applied), the saved settings, or why the file can't be used.
 */
export interface SavedCameraSettingsRead {
  settings: SavedCameraSettings | null;
  error?: string;
}

export async function readSavedCameraSettings(
  file: string
): Promise<SavedCameraSettingsRead> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { settings: null };
    }
    return {
      settings: null,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
  try {
    const settings = parseSavedCameraSettings(JSON.parse(text));
    return settings
      ? { settings }
      : { settings: null, error: 'values missing or out of range' };
  } catch (error) {
    return {
      settings: null,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * The saved settings, or null when there are none. A missing file is normal (settings
 * never applied); an unreadable or invalid one is logged and treated the same way.
 */
export async function loadSavedCameraSettings(
  file: string,
  log: (message: string) => void = console.warn
): Promise<SavedCameraSettings | null> {
  const read = await readSavedCameraSettings(file);
  if (read.error)
    log(`[Camera] Ignoring ${CAMERA_SETTINGS_FILE}: ${read.error}`);
  return read.settings;
}

// Tries at names with a counter before giving up, when copies share a timestamp.
const MAX_KEEP_ATTEMPTS = 100;

/**
 * Copy a settings file that can't be used to <file>.unreadable-<time>, never over an
 * earlier copy, so replacing it loses nothing. Returns the copy's path.
 */
export async function keepUnreadableCameraSettings(
  file: string,
  now: Date = new Date()
): Promise<string> {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  for (let n = 0; n < MAX_KEEP_ATTEMPTS; n++) {
    const copy = `${file}.unreadable-${stamp}${n ? `-${n}` : ''}`;
    try {
      await fs.copyFile(file, copy, fsConstants.COPYFILE_EXCL);
      return copy;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
    }
  }
  throw new Error(`Too many copies of ${CAMERA_SETTINGS_FILE} already kept`);
}

/** A failed save, with the code shown on Camera Settings (CAMERA_SETTINGS_SAVE_ERRORS). */
export class CameraSettingsSaveError extends Error {
  constructor(
    readonly code: CameraSettingsSaveErrorCode,
    detail?: string
  ) {
    super(
      detail
        ? `${CAMERA_SETTINGS_SAVE_ERRORS[code].title}: ${detail}`
        : CAMERA_SETTINGS_SAVE_ERRORS[code].title
    );
    this.name = 'CameraSettingsSaveError';
  }
}

/** The code for a file-system error while saving. */
export function saveErrorCode(error: unknown): CameraSettingsSaveErrorCode {
  switch ((error as NodeJS.ErrnoException)?.code) {
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return 'CAM-SAVE-02';
    case 'ENOSPC':
      return 'CAM-SAVE-03';
    case 'EBUSY':
      return 'CAM-SAVE-04';
    default:
      return 'CAM-SAVE-99';
  }
}

let tmpCounter = 0;

/**
 * Save exposure, gain and gamma: into the folder (created if missing) through a temp
 * file of its own and a rename, so a crash or a second Apply never leaves half a file.
 * Throws a CameraSettingsSaveError.
 */
export async function saveCameraSettings(
  file: string,
  settings: Partial<CameraSettings>
): Promise<void> {
  const saved = parseSavedCameraSettings(settings);
  if (!saved) throw new CameraSettingsSaveError('CAM-SAVE-01');
  const tmp = `${file}.${process.pid}-${++tmpCounter}.tmp`;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(tmp, JSON.stringify(saved, null, 2) + '\n', 'utf8');
    await fs.rename(tmp, file);
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch((): undefined => undefined);
    throw new CameraSettingsSaveError(
      saveErrorCode(error),
      error instanceof Error ? error.message : 'Unknown error'
    );
  }
}

export interface CameraSettingsSessionDeps {
  /** ~/.bloom/camera-settings.json */
  file: string;
  /** The built-in defaults, under the saved values. */
  defaults: CameraSettings;
  /** Adds the camera IP from Machine Configuration. */
  withCameraIp: (settings: CameraSettings) => CameraSettings;
  log?: (message: string) => void;
}

/**
 * The camera settings for this run of the app: the saved ones, loaded the first time
 * they're asked for, until settings are applied; applied settings are saved for the
 * next run.
 */
export function createCameraSettingsSession(deps: CameraSettingsSessionDeps) {
  const log = deps.log ?? console.warn;
  let current: CameraSettings | null = null;
  let source: CameraSettingsSource | null = null;
  // Why the last Apply wasn't saved, kept so the page still says so after leaving it.
  let saveError: CameraSettingsWithSource['saveError'];
  let checked = false;
  let loading: Promise<void> | null = null;
  // Why the saved file couldn't be used, when it was last read (#532).
  let unreadable: string | null = null;

  return {
    /**
     * The current settings and where they came from; null when there are none; or why
     * the saved file can't be used, while nothing has been applied this session.
     */
    async get(): Promise<
      CameraSettingsWithSource | CameraSettingsLoadError | null
    > {
      if (!checked) {
        // Callers that arrive during a load wait for it.
        loading ??= readSavedCameraSettings(deps.file).then((read) => {
          loading = null;
          if (read.error) {
            // Not marked checked: the next get (Retry) reads the file again.
            unreadable = read.error;
            log(`[Camera] Couldn't use ${CAMERA_SETTINGS_FILE}: ${read.error}`);
            return;
          }
          checked = true;
          unreadable = null;
          if (read.settings && !current) {
            current = deps.withCameraIp({ ...deps.defaults, ...read.settings });
            source = 'saved';
          }
        });
        await loading;
      }
      if (!current) return unreadable ? { loadError: unreadable } : null;
      return saveError
        ? { ...current, source, saveError }
        : { ...current, source };
    },

    /**
     * Record settings the camera accepted, and save them for the next run. Says whether
     * they were saved, and why not (with its code) if they weren't.
     */
    async applied(settings: Partial<CameraSettings>): Promise<{
      settings: CameraSettings;
      saved: boolean;
      saveError?: { code: CameraSettingsSaveErrorCode; message: string };
    }> {
      const fileUnchecked = !checked || unreadable !== null;
      current = { ...(current ?? deps.defaults), ...settings };
      // A first load after this must not replace what was just applied.
      checked = true;
      try {
        // Never save over a file that can't be used without keeping a copy (#532).
        if (fileUnchecked && (await readSavedCameraSettings(deps.file)).error) {
          const copy = await keepUnreadableCameraSettings(deps.file);
          log(
            `[Camera] Kept the unreadable ${CAMERA_SETTINGS_FILE} as ${copy}`
          );
        }
        unreadable = null;
        await saveCameraSettings(deps.file, current);
        source = 'applied';
        saveError = undefined;
        return { settings: current, saved: true };
      } catch (error) {
        // A failed copy of an unreadable file is a file-system error too.
        const code =
          error instanceof CameraSettingsSaveError
            ? error.code
            : saveErrorCode(error);
        const message =
          error instanceof Error ? error.message : 'Unknown error';
        log(`[Camera] Couldn't save the camera settings (${code}): ${message}`);
        source = 'applied-unsaved';
        saveError = { code, message };
        return {
          settings: current,
          saved: false,
          saveError: { code, message },
        };
      }
    },
  };
}
