/**
 * Listing for the Capture Scan page's Scan Files panel.
 *
 * The panel shows the current scan session's newest images. Only the session
 * folder is listed, never the whole scan output folder, which can hold tens
 * of thousands of images.
 */

import * as fs from 'fs';
import * as path from 'path';
import { SCAN_FILES_LIMIT } from '../types/graviscan';

export { SCAN_FILES_LIMIT };

const IMAGE_EXTENSIONS = new Set(['.tif', '.tiff', '.png', '.jpg', '.jpeg']);

export interface ScanFileEntry {
  name: string;
  path: string;
  size: number;
  modifiedAt: string;
  folder: string;
}

export interface ListScanFilesResponse {
  success: boolean;
  files: ScanFileEntry[];
  error?: string;
}

/**
 * The newest `limit` images directly in `dir`, newest first. Subfolders are
 * not listed. A missing `dir` (a session folder not created yet) gives no
 * files; images that can't be read are skipped. Other errors reading `dir`
 * are thrown.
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

  const folder = path.basename(dir);
  const images = await Promise.all(
    entries
      .filter(
        (e) =>
          !e.isDirectory() &&
          IMAGE_EXTENSIONS.has(path.extname(e.name).toLowerCase())
      )
      .map(async (e) => {
        const filePath = path.join(dir, e.name);
        try {
          const stat = await fs.promises.stat(filePath);
          if (!stat.isFile()) return null;
          return {
            name: e.name,
            path: filePath,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
          };
        } catch {
          return null;
        }
      })
  );

  return images
    .filter((f): f is NonNullable<typeof f> => f !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name))
    .slice(0, limit)
    .map((f) => ({
      name: f.name,
      path: f.path,
      size: f.size,
      modifiedAt: new Date(f.mtimeMs).toISOString(),
      folder,
    }));
}

/**
 * The `graviscan:list-scan-files` response. With no session folder there is
 * nothing to show, so nothing is read.
 */
export async function listScanFilesResponse(
  dirPath?: string
): Promise<ListScanFilesResponse> {
  if (!dirPath) return { success: true, files: [] };
  try {
    return { success: true, files: await listRecentScanFiles(dirPath) };
  } catch (error) {
    console.error('[GraviScan] Error listing scan files:', error);
    return {
      success: false,
      files: [],
      error: error instanceof Error ? error.message : 'Failed to list files',
    };
  }
}
