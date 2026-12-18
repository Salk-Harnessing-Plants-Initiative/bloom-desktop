/**
 * Listing for the Capture Scan page's Scan Files panel.
 *
 * The panel shows the current scan session's images, one page at a time,
 * newest first. Only the session folder is listed, never the whole scan
 * output folder, which can hold tens of thousands of images.
 */

import * as fs from 'fs';
import * as path from 'path';
import { SCAN_FILES_PAGE_SIZE } from '../types/graviscan';

const IMAGE_EXTENSIONS = new Set(['.tif', '.tiff', '.png', '.jpg', '.jpeg']);

export interface ScanFileEntry {
  name: string;
  path: string;
  size: number;
  modifiedAt: string;
  folder: string;
}

export interface ScanFilesPage {
  /** The images on this page, newest first. */
  files: ScanFileEntry[];
  /** How many images the session folder holds. */
  total: number;
  /** The page returned, counted from 0. */
  page: number;
}

export interface ListScanFilesResponse extends ScanFilesPage {
  success: boolean;
  error?: string;
}

/**
 * One page of the images directly in `dir`, newest first. Subfolders are not
 * listed. A page past the end gives the last page; anything that is not a
 * whole number of 0 or more gives the first. A missing `dir` (a session folder
 * not created yet) gives no files; images that can't be read are skipped.
 * Other errors reading `dir` are thrown.
 */
export async function listScanFilesPage(
  dir: string,
  page = 0,
  pageSize: number = SCAN_FILES_PAGE_SIZE
): Promise<ScanFilesPage> {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { files: [], total: 0, page: 0 };
    }
    throw error;
  }

  const folder = path.basename(dir);
  const images = (
    await Promise.all(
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
    )
  ).filter((f): f is NonNullable<typeof f> => f !== null);

  const total = images.length;
  const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
  const safePage =
    Number.isInteger(page) && page > 0 ? Math.min(page, lastPage) : 0;
  const start = safePage * pageSize;

  const files = images
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name))
    .slice(start, start + pageSize)
    .map((f) => ({
      name: f.name,
      path: f.path,
      size: f.size,
      modifiedAt: new Date(f.mtimeMs).toISOString(),
      folder,
    }));

  return { files, total, page: safePage };
}

/**
 * The `graviscan:list-scan-files` response. With no session folder there is
 * nothing to show, so nothing is read.
 */
export async function listScanFilesResponse(
  dirPath?: string,
  page?: number
): Promise<ListScanFilesResponse> {
  if (!dirPath) return { success: true, files: [], total: 0, page: 0 };
  try {
    return { success: true, ...(await listScanFilesPage(dirPath, page)) };
  } catch (error) {
    console.error('[GraviScan] Error listing scan files:', error);
    return {
      success: false,
      files: [],
      total: 0,
      page: 0,
      error: error instanceof Error ? error.message : 'Failed to list files',
    };
  }
}
