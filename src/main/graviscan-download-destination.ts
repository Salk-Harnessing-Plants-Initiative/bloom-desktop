/**
 * Where a GraviScan download may be saved: only a folder on an external drive,
 * such as a USB disk the desktop mounts under /media/<user>. Never the
 * station's own disks: the system disk holds the app database, and the image
 * disk holds the scans. A wave can be close to 100 GB.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const NO_DRIVE_MESSAGE =
  'Plug in a USB drive to download. Downloads are saved only to an external drive.';
export const READ_ONLY_DRIVE_MESSAGE =
  "The USB drive that is plugged in can't be written to (it may be read-only). Use another drive, or check this one on another computer.";
export const NOT_EXTERNAL_MESSAGE =
  "Choose a folder on a USB drive. Downloads are saved only to an external drive, not to this computer's own disks.";

/** Folders under which the desktop mounts removable drives. */
export function externalMountRoots(
  platform: NodeJS.Platform = process.platform
): string[] {
  if (platform === 'linux') return ['/media', '/run/media'];
  // Developers' Macs, so downloads can be tried with a USB stick.
  if (platform === 'darwin') return ['/Volumes'];
  return [];
}

/** Where the folder dialog opens: the current user's drives, on Linux. */
export function defaultDownloadFolder(
  platform: NodeJS.Platform = process.platform
): string | undefined {
  if (platform === 'linux') return path.join('/media', os.userInfo().username);
  if (platform === 'darwin') return '/Volumes';
  return undefined;
}

export interface DestinationCheck {
  /** Folders under which external drives are mounted. */
  mountRoots: string[];
  /** Folders whose disks must never receive a download. */
  protectedDirs: string[];
  /** The id of the disk a path is on. */
  deviceOf?: (p: string) => Promise<number>;
}

const statDevice = async (p: string) => (await fs.promises.stat(p)).dev;

/** The nearest folder at or above `dir` that exists. */
export async function nearestExisting(dir: string): Promise<string> {
  let target = path.resolve(dir);
  for (;;) {
    try {
      await fs.promises.access(target);
      return target;
    } catch {
      const parent = path.dirname(target);
      if (parent === target) return target;
      target = parent;
    }
  }
}

const reasonOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Unknown error';

/** problem is null when the folder can take a download. */
interface DestinationState {
  problem: string | null;
  readOnly?: boolean;
}

async function destinationState(
  dir: string,
  check: DestinationCheck
): Promise<DestinationState> {
  const deviceOf = check.deviceOf ?? statDevice;
  let real: string;
  try {
    real = await fs.promises.realpath(dir);
  } catch (error) {
    console.warn(`[GraviScan:DOWNLOAD] Can't open ${dir}: ${reasonOf(error)}`);
    return {
      problem: `The folder ${dir} can't be opened. Is the drive still plugged in?`,
    };
  }

  if (!check.mountRoots.some((root) => isInside(root, real))) {
    return { problem: NOT_EXTERNAL_MESSAGE };
  }

  try {
    const device = await deviceOf(real);
    for (const dirToProtect of check.protectedDirs) {
      if ((await deviceOf(await nearestExisting(dirToProtect))) === device) {
        return { problem: NOT_EXTERNAL_MESSAGE };
      }
    }
  } catch (error) {
    // e.g. a drive that was pulled out without ejecting leaves a dead mount.
    console.warn(`[GraviScan:DOWNLOAD] Can't read ${real}: ${reasonOf(error)}`);
    return {
      problem: `The folder ${real} can't be read. Is the drive still plugged in?`,
    };
  }

  try {
    await fs.promises.access(real, fs.constants.W_OK);
  } catch {
    return {
      readOnly: true,
      problem: `Can't save to ${real}: the drive is read-only or can't be written. Use another drive, or check this one on another computer.`,
    };
  }
  return { problem: null };
}

/**
 * Why `dir` can't take a download, or null when it can. The folder must be
 * on a mounted external drive, not on the disk of any protected folder, and
 * writable.
 */
export async function destinationProblem(
  dir: string,
  check: DestinationCheck
): Promise<string | null> {
  const state = await destinationState(dir, check);
  return state.problem;
}

/** Whether `child` is strictly inside the folder `parent`. */
export function isInside(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  // '..' only as a whole step up: a folder may be named '..x'.
  const up = relative === '..' || relative.startsWith('..' + path.sep);
  return relative !== '' && !up && !path.isAbsolute(relative);
}

/**
 * The experiment name as one folder name that USB drives accept: FAT32,
 * exFAT and NTFS refuse \ / : * ? " < > | and control characters, and
 * Windows drops trailing dots and spaces. The CSVs keep the real name.
 */
export function safeFolderName(name: string): string {
  const safe = name
    // Control characters are what this removes, so the rule doesn't apply.
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '');
  return safe === '' || safe === '.' || safe === '..' ? '_' : safe;
}

async function subfolders(dir: string): Promise<string[]> {
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(dir, entry.name));
  } catch {
    // A mount folder that isn't there (e.g. /run/media) has no drives.
    return [];
  }
}

export type ExternalDriveState = 'writable' | 'read-only' | 'none';

/**
 * Whether a drive that could take a download is plugged in: some folder one
 * or two levels under a mount folder (/media/<user>/<drive> on Ubuntu,
 * /media/<drive> elsewhere) passes destinationProblem. 'read-only' when the
 * only drives found can't be written.
 */
export async function externalDriveState(
  check: DestinationCheck
): Promise<ExternalDriveState> {
  let readOnly = false;
  for (const root of check.mountRoots) {
    const level1 = await subfolders(root);
    const level2 = (await Promise.all(level1.map(subfolders))).flat();
    for (const candidate of [...level1, ...level2]) {
      const state = await destinationState(candidate, check);
      if (state.problem === null) return 'writable';
      if (state.readOnly) readOnly = true;
    }
  }
  return readOnly ? 'read-only' : 'none';
}
