/**
 * Writing a GraviScan download to a USB drive so that it is really on the
 * drive when the download says it is done, and telling a problem with the
 * drive itself (full, unplugged, read-only) from a problem with one file.
 *
 * Linux keeps written data in memory and writes it to the drive later. A
 * drive pulled out right after a copy "finished" can lose the last files,
 * so every file is flushed (fsync) before it counts as copied.
 */

import * as fs from 'fs';

/** Copy a file and flush it to the drive before returning. */
export async function copyFileToDrive(src: string, dest: string) {
  await fs.promises.copyFile(src, dest);
  const handle = await fs.promises.open(dest, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Write a text file and flush it to the drive before returning. */
export async function writeFileToDrive(file: string, text: string) {
  const handle = await fs.promises.open(file, 'w');
  try {
    await handle.writeFile(text, 'utf-8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// Some systems can't open or flush a folder (e.g. Windows); the files in it
// are flushed already, so that is not an error.
const CANNOT_SYNC_FOLDER = new Set(['EISDIR', 'EPERM', 'EACCES', 'EINVAL']);

/** Flush a folder's entries (the new file names) to the drive. */
export async function syncFolder(dir: string) {
  let handle: fs.promises.FileHandle;
  try {
    handle = await fs.promises.open(dir, 'r');
  } catch (error) {
    if (CANNOT_SYNC_FOLDER.has((error as NodeJS.ErrnoException).code ?? ''))
      return;
    throw error;
  }
  try {
    await handle.sync();
  } catch (error) {
    if (!CANNOT_SYNC_FOLDER.has((error as NodeJS.ErrnoException).code ?? ''))
      throw error;
  } finally {
    await handle.close();
  }
}

const canWrite = async (dir: string) =>
  fs.promises.access(dir, fs.constants.W_OK).then(
    () => true,
    () => false
  );
const canRead = async (file: string) =>
  fs.promises.access(file, fs.constants.R_OK).then(
    () => true,
    () => false
  );

/**
 * In plain words, why the drive can't take any more of the download, or null
 * when the error is about one file only (e.g. a scan image missing on /data)
 * and the download should go on.
 */
export async function driveProblem(
  error: unknown,
  waveDir: string,
  src?: string
): Promise<string | null> {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'the drive is full';
  if (code === 'EROFS') return 'the drive became read-only';
  if (!(await canWrite(waveDir))) {
    // The folder being written is gone or locked: the drive was pulled out.
    return 'the drive was disconnected or can no longer be written';
  }
  if (code === 'EIO' && (src === undefined || (await canRead(src)))) {
    return 'the drive stopped responding (input/output error)';
  }
  return null;
}
