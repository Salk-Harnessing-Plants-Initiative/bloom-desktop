/**
 * Listing for the Capture Scan page's Scan Files panel.
 *
 * The scan output folder can hold tens of thousands of images, so this
 * returns only the newest few and reads only the folders it needs: it walks
 * the subfolders newest first and stops once the remaining folders are
 * clearly older than everything it has kept.
 */

import * as fs from 'fs';
import * as path from 'path';
import { SCAN_FILES_LIMIT } from '../types/graviscan';

export { SCAN_FILES_LIMIT };

/**
 * A folder's time is set when an image is created in it, but the image's own
 * time is set when writing finishes, a little later. A folder is only skipped
 * when it is older than the oldest kept image by more than this margin, so an
 * image still being written when its folder's time was set is never missed.
 */
export const FOLDER_TIME_MARGIN_MS = 10 * 60 * 1000;

const IMAGE_EXTENSIONS = new Set(['.tif', '.tiff', '.png', '.jpg', '.jpeg']);

export interface ScanFileEntry {
  name: string;
  path: string;
  size: number;
  modifiedAt: string;
  folder: string;
}

interface Candidate {
  name: string;
  path: string;
  size: number;
  mtimeMs: number;
  folder: string;
}

function isImage(name: string): boolean {
  return IMAGE_EXTENSIONS.has(path.extname(name).toLowerCase());
}

function newestFirst(a: Candidate, b: Candidate): number {
  return b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name);
}

/** Stat the images among `names`; files that can't be read are skipped. */
async function statImages(
  dir: string,
  names: string[],
  folder: string
): Promise<Candidate[]> {
  const stats = await Promise.all(
    names.filter(isImage).map(async (name) => {
      const filePath = path.join(dir, name);
      try {
        const stat = await fs.promises.stat(filePath);
        if (!stat.isFile()) return null;
        return {
          name,
          path: filePath,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          folder,
        };
      } catch {
        return null;
      }
    })
  );
  return stats.filter((c): c is Candidate => c !== null);
}

/**
 * The newest `limit` images in `dir` and its immediate subfolders, newest
 * first. A missing `dir` gives no files; unreadable subfolders and files are
 * skipped. Other errors reading `dir` itself are thrown.
 */
export async function listRecentScanFiles(
  dir: string,
  limit: number = SCAN_FILES_LIMIT
): Promise<ScanFileEntry[]> {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }

  // Images directly in `dir` (a session folder, or loose files in the
  // output folder).
  let kept = (
    await statImages(
      dir,
      entries.filter((e) => !e.isDirectory()).map((e) => e.name),
      path.basename(dir)
    )
  )
    .sort(newestFirst)
    .slice(0, limit);

  // Subfolders, newest first by the folder's own time.
  const folders = (
    await Promise.all(
      entries
        .filter((e) => e.isDirectory())
        .map(async (e) => {
          const folderPath = path.join(dir, e.name);
          try {
            const stat = await fs.promises.stat(folderPath);
            return { name: e.name, path: folderPath, mtimeMs: stat.mtimeMs };
          } catch {
            return null;
          }
        })
    )
  )
    .filter((f): f is { name: string; path: string; mtimeMs: number } => !!f)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const folder of folders) {
    if (kept.length >= limit) {
      const oldestKept = kept[kept.length - 1].mtimeMs;
      if (folder.mtimeMs < oldestKept - FOLDER_TIME_MARGIN_MS) break;
    }

    let names: string[];
    try {
      names = await fs.promises.readdir(folder.path);
    } catch {
      continue;
    }
    const images = await statImages(folder.path, names, folder.name);
    kept = [...kept, ...images].sort(newestFirst).slice(0, limit);
  }

  return kept.map((c) => ({
    name: c.name,
    path: c.path,
    size: c.size,
    modifiedAt: new Date(c.mtimeMs).toISOString(),
    folder: c.folder,
  }));
}
