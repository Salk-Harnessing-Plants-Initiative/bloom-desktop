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

/**
 * Why `dir` can't take a download, or null when it can. The folder must be
 * on a mounted external drive, not on the disk of any protected folder, and
 * writable.
 */
export async function destinationProblem(
  dir: string,
  check: DestinationCheck
): Promise<string | null> {
  const deviceOf = check.deviceOf ?? statDevice;
  let real: string;
  try {
    real = await fs.promises.realpath(dir);
  } catch {
    return `The folder ${dir} can't be opened. Is the drive still plugged in?`;
  }

  const onMountedDrive = check.mountRoots.some((root) =>
    real.startsWith(path.resolve(root) + path.sep)
  );
  if (!onMountedDrive) return NOT_EXTERNAL_MESSAGE;

  const device = await deviceOf(real);
  for (const dirToProtect of check.protectedDirs) {
    if ((await deviceOf(await nearestExisting(dirToProtect))) === device) {
      return NOT_EXTERNAL_MESSAGE;
    }
  }

  try {
    await fs.promises.access(real, fs.constants.W_OK);
  } catch {
    return `Can't save to ${real}. Check that the drive isn't read-only.`;
  }
  return null;
}

async function subfolders(dir: string): Promise<string[]> {
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

/**
 * Whether a drive that could take a download is plugged in: some folder one
 * or two levels under a mount folder (/media/<user>/<drive> on Ubuntu,
 * /media/<drive> elsewhere) passes destinationProblem.
 */
export async function hasExternalDrive(
  check: DestinationCheck
): Promise<boolean> {
  for (const root of check.mountRoots) {
    const level1 = await subfolders(root);
    const level2 = (await Promise.all(level1.map(subfolders))).flat();
    for (const candidate of [...level1, ...level2]) {
      if ((await destinationProblem(candidate, check)) === null) return true;
    }
  }
  return false;
}
