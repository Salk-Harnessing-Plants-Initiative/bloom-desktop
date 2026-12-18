/**
 * GraviScan image download: copies one wave of an experiment's images and its
 * metadata CSVs into <chosen folder>/<experiment name>/wave_N/. Never a whole
 * experiment: the rig's largest is ~2.5 TB.
 *
 * - The operator chooses the folder, and it must be on an external drive (see
 *   graviscan-download-destination.ts), never on the station's own disks.
 *   With no such drive plugged in, no folder dialog opens.
 * - Scans are read DOWNLOAD_BATCH_SIZE at a time. One wave's rows are kept in
 *   memory (the rig's largest wave is ~1,720 scans).
 * - Before anything is written, the files' sizes are added up and compared
 *   with the free space on the drive.
 * - One download at a time, and none while a scan is running.
 * - Every file is flushed to the drive before it counts as copied, so "done"
 *   means the data is on the drive (see graviscan-download-files.ts).
 * - If the drive itself fails (full, unplugged, read-only), the download
 *   stops and says why; a single missing scan image doesn't stop it.
 * - Progress is reported in bytes, at most every DOWNLOAD_PROGRESS_INTERVAL_MS,
 *   and always ends with an event marked `done`, even when writing fails.
 *
 * The files, file names and CSVs inside the wave folder are the same as the
 * earlier one-query implementation wrote. The experiment folder's name has
 * characters USB drives refuse replaced (safeFolderName).
 */

import * as fs from 'fs';
import * as path from 'path';
import type { PrismaClient } from '@prisma/client';
import type {
  DownloadImagesParams,
  DownloadImagesResult,
  DownloadProgress,
  DownloadRefusalReason,
} from '../types/graviscan';
import {
  NO_DRIVE_MESSAGE,
  READ_ONLY_DRIVE_MESSAGE,
  nearestExisting,
  safeFolderName,
  type ExternalDriveState,
} from './graviscan-download-destination';
import {
  copyFileToDrive,
  driveProblem,
  syncFolder,
  writeFileToDrive,
} from './graviscan-download-files';

export const DOWNLOAD_BATCH_SIZE = 500;
export const DOWNLOAD_COPY_CONCURRENCY = 4;
export const DOWNLOAD_PROGRESS_INTERVAL_MS = 250;
const BYTES_PER_GB = 1e9;
/** Left free on the drive, so it never fills completely. */
export const DOWNLOAD_MIN_FREE_BYTES = 1 * BYTES_PER_GB;

export const SCAN_IN_PROGRESS_MESSAGE =
  'A scan is in progress. Download after it finishes.';
export const ALREADY_DOWNLOADING_MESSAGE =
  'Another download is running. Wait for it to finish, then try again.';
export const WAVE_REQUIRED_MESSAGE =
  'Choose one wave to download. Whole experiments are not downloaded at once.';

export type DownloadDbLike = Pick<
  PrismaClient,
  'graviScan' | 'graviExperimentWaveMetadata' | 'experiment'
>;

export interface DiskSpace {
  /** Bytes available to this user. */
  freeBytes: number;
  totalBytes: number;
}

export interface DownloadDeps {
  db: DownloadDbLike;
  /** Where a stored image path is on disk now, or null if it can't be found. */
  resolvePath: (storedPath: string) => string | null;
  isScanActive: () => boolean;
  /** The download running now, if any. Shared by every call. */
  inFlight: Set<string>;
  /** Whether a drive that could take the download is plugged in. */
  externalDrive: () => Promise<ExternalDriveState>;
  /** Asks the operator for a folder; null when they cancel. */
  chooseFolder: () => Promise<string | null>;
  /** Why a folder can't take the download, or null when it can. */
  checkFolder: (dir: string) => Promise<string | null>;
  onProgress?: (progress: DownloadProgress) => void;
  diskSpace?: (dir: string) => Promise<DiskSpace>;
  copyFile?: (src: string, dest: string) => Promise<void>;
  now?: () => number;
}

const formatGb = (bytes: number) => `${(bytes / BYTES_PER_GB).toFixed(1)} GB`;

function refused(
  reason: DownloadRefusalReason,
  message: string,
  extra: Partial<DownloadImagesResult> = {}
): DownloadImagesResult {
  const errors = message ? [message] : [];
  return { success: false, total: 0, copied: 0, errors, reason, ...extra };
}

/** Free and total bytes of the disk that holds `dir`. */
export async function diskSpaceOf(dir: string): Promise<DiskSpace> {
  const s = await fs.promises.statfs(await nearestExisting(dir));
  return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
}

async function sizeOf(file: string): Promise<number> {
  try {
    return (await fs.promises.stat(file)).size;
  } catch {
    // Missing files are reported by the copy, as before.
    return 0;
  }
}

function inBatches<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}

// CSV cells may carry commas, quotes, or newlines (custom_note free text).
// Quote any cell containing those and escape embedded quotes.
function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

const isoDay = (date: Date | null) =>
  date ? date.toISOString().split('T')[0] : '';
const csvLine = (cells: (string | number | null | undefined)[]) =>
  cells.map(csvCell).join(',');

const META_HEADER =
  'experiment,wave_number,plate_barcode,plate_index,grid_mode,capture_date,accession,transplant_date,custom_note,image_filename';
const PLATES_HEADER =
  'experiment,wave_number,plate_id,accession,transplant_date,custom_note';
const SECTIONS_HEADER =
  'experiment,wave_number,plate_id,section_id,plant_qr,medium';

interface PlateRow {
  plate_id: string;
  accession: string;
  transplant_date: Date | null;
  custom_note: string | null;
  sections: {
    plate_section_id: string;
    plant_qr: string;
    medium: string | null;
  }[];
}

interface FileToCopy {
  src: string;
  dest: string;
  size: number;
}

/**
 * Download one wave of an experiment's images to a folder the operator
 * chooses, or refuse before writing anything.
 */
export async function downloadExperimentImages(
  deps: DownloadDeps,
  params: DownloadImagesParams
): Promise<DownloadImagesResult> {
  // The type says a wave is required; this also holds for any caller that
  // gets around the type, so a whole experiment is never copied.
  const wave: unknown = params.waveNumber;
  if (typeof wave !== 'number' || !Number.isInteger(wave) || wave < 0) {
    return refused('wave-required', WAVE_REQUIRED_MESSAGE);
  }
  if (deps.inFlight.size > 0) {
    return refused('already-downloading', ALREADY_DOWNLOADING_MESSAGE);
  }
  if (deps.isScanActive()) {
    return refused('scan-in-progress', SCAN_IN_PROGRESS_MESSAGE);
  }
  const key = `${params.experimentId}:${params.waveNumber}`;
  deps.inFlight.add(key);
  try {
    // Say so before opening a folder dialog that has nothing to choose.
    const drive = await deps.externalDrive();
    if (drive === 'none') return refused('no-drive', NO_DRIVE_MESSAGE);
    if (drive === 'read-only') {
      return refused('read-only-drive', READ_ONLY_DRIVE_MESSAGE);
    }
    const folder = await deps.chooseFolder();
    if (!folder) return refused('cancelled', '');
    const problem = await deps.checkFolder(folder);
    if (problem) return refused('not-external', problem);
    return await runDownload(deps, params, folder);
  } finally {
    deps.inFlight.delete(key);
  }
}

async function wavePlates(
  db: DownloadDbLike,
  params: DownloadImagesParams
): Promise<PlateRow[]> {
  // GraviScan experiments link plates per wave; older experiments have one
  // accession on the experiment itself.
  const link = await db.graviExperimentWaveMetadata.findUnique({
    where: {
      experiment_id_wave_number: {
        experiment_id: params.experimentId,
        wave_number: params.waveNumber,
      },
    },
    include: {
      accession: {
        include: { graviPlateAccessions: { include: { sections: true } } },
      },
    },
  });
  if (link) return link.accession.graviPlateAccessions;
  const experiment = await db.experiment.findUnique({
    where: { id: params.experimentId },
    select: {
      accession: {
        select: { graviPlateAccessions: { include: { sections: true } } },
      },
    },
  });
  return experiment?.accession?.graviPlateAccessions ?? [];
}

function platesCsvs(params: DownloadImagesParams, plates: PlateRow[]) {
  const name = params.experimentName;
  const wave = params.waveNumber;
  const platesRows = plates.map((plate) =>
    csvLine([
      name,
      wave,
      plate.plate_id,
      plate.accession,
      isoDay(plate.transplant_date),
      plate.custom_note,
    ])
  );
  const sectionsRows = plates.flatMap((plate) =>
    (plate.sections ?? []).map((section) =>
      csvLine([
        name,
        wave,
        plate.plate_id,
        section.plate_section_id,
        section.plant_qr,
        section.medium,
      ])
    )
  );
  return { platesRows, sectionsRows };
}

async function runDownload(
  deps: DownloadDeps,
  params: DownloadImagesParams,
  folder: string
): Promise<DownloadImagesResult> {
  const { db } = deps;
  const copyFile = deps.copyFile ?? copyFileToDrive;
  const now = deps.now ?? Date.now;
  // The CSVs keep the real name; the folder gets one the drive accepts.
  const expDir = path.join(folder, safeFolderName(params.experimentName));
  const waveDir = path.join(expDir, `wave_${params.waveNumber}`);

  // The wave's scan ids in download order, then the scans 500 at a time.
  const idRows = await db.graviScan.findMany({
    where: {
      experiment_id: params.experimentId,
      deleted: false,
      wave_number: params.waveNumber,
    },
    select: { id: true },
    orderBy: [{ capture_date: 'asc' }, { plate_index: 'asc' }, { id: 'asc' }],
  });
  if (idRows.length === 0) {
    return { success: true, total: 0, copied: 0, errors: [], savedTo: expDir };
  }

  const plates = await wavePlates(db, params);
  const metaRows: string[] = [];
  const files: FileToCopy[] = [];
  for (const batch of inBatches(
    idRows.map((row) => row.id),
    DOWNLOAD_BATCH_SIZE
  )) {
    const scans = await db.graviScan.findMany({
      where: { id: { in: batch } },
      select: {
        id: true,
        plate_barcode: true,
        plate_index: true,
        grid_mode: true,
        capture_date: true,
        transplant_date: true,
        custom_note: true,
        images: { select: { path: true } },
      },
    });
    const byId = new Map(scans.map((scan) => [scan.id, scan]));
    const batchFiles: Omit<FileToCopy, 'size'>[] = [];
    for (const id of batch) {
      const scan = byId.get(id);
      if (!scan) continue; // deleted since the ids were read
      const accession =
        plates.find((p) => p.plate_id === scan.plate_barcode)?.accession ?? '';
      for (const img of scan.images) {
        const src = deps.resolvePath(img.path);
        if (!src) continue;
        const filename = path.basename(src);
        batchFiles.push({ src, dest: path.join(waveDir, filename) });
        metaRows.push(
          csvLine([
            params.experimentName,
            params.waveNumber,
            scan.plate_barcode,
            scan.plate_index,
            scan.grid_mode,
            scan.capture_date.toISOString(),
            accession,
            isoDay(scan.transplant_date),
            scan.custom_note,
            filename,
          ])
        );
      }
    }
    const sizes = await Promise.all(batchFiles.map((f) => sizeOf(f.src)));
    batchFiles.forEach((f, i) => files.push({ ...f, size: sizes[i] }));
  }

  // Reading the wave can take a while; check again just before writing.
  const folderProblem = await deps.checkFolder(folder);
  if (folderProblem) return refused('not-external', folderProblem);
  if (deps.isScanActive()) {
    return refused('scan-in-progress', SCAN_IN_PROGRESS_MESSAGE);
  }

  const filesTotal = files.length;
  const bytesTotal = files.reduce((sum, f) => sum + f.size, 0);
  const space = await (deps.diskSpace ?? diskSpaceOf)(folder);
  if (bytesTotal > space.freeBytes - DOWNLOAD_MIN_FREE_BYTES) {
    return refused(
      'not-enough-space',
      `Not enough space on the drive: this wave needs ${formatGb(bytesTotal)} and ${formatGb(space.freeBytes)} is free (${formatGb(DOWNLOAD_MIN_FREE_BYTES)} is kept free).`,
      { neededBytes: bytesTotal, freeBytes: space.freeBytes }
    );
  }

  let filesDone = 0;
  let bytesDone = 0;
  let copied = 0;
  const errors: string[] = [];
  let lastReport = -Infinity;
  const report = (force: boolean, done = false) => {
    const t = now();
    if (!force && t - lastReport < DOWNLOAD_PROGRESS_INTERVAL_MS) return;
    lastReport = t;
    deps.onProgress?.({
      experimentId: params.experimentId,
      experimentName: params.experimentName,
      waveNumber: params.waveNumber,
      filesDone,
      filesTotal,
      bytesDone,
      bytesTotal,
      done,
    });
  };

  // Set when the drive itself fails; every worker then stops.
  let stoppedBecause: string | null = null;
  let next = 0;
  const worker = async () => {
    while (stoppedBecause === null && next < files.length) {
      const file = files[next++];
      try {
        await copyFile(file.src, file.dest);
        copied++;
      } catch (err) {
        const cause = await driveProblem(err, waveDir, file.src);
        if (cause) {
          stoppedBecause ??= cause;
          return;
        }
        errors.push(
          `${path.basename(file.src)}: ${err instanceof Error ? err.message : 'Copy failed'}`
        );
      }
      filesDone++;
      bytesDone += file.size;
      report(false);
    }
  };

  const stopped = (cause: string): DownloadImagesResult => ({
    success: false,
    total: filesTotal,
    copied,
    errors: [cause, ...errors],
    savedTo: expDir,
    reason: 'failed',
  });

  report(true);
  try {
    await fs.promises.mkdir(waveDir, { recursive: true });
    await writeFileToDrive(
      path.join(waveDir, 'metadata.csv'),
      [META_HEADER, ...metaRows].join('\n') + '\n'
    );
    // plates/sections only when there's data, so analysts don't get empty
    // files.
    const { platesRows, sectionsRows } = platesCsvs(params, plates);
    if (platesRows.length > 0) {
      await writeFileToDrive(
        path.join(waveDir, 'plates.csv'),
        [PLATES_HEADER, ...platesRows].join('\n') + '\n'
      );
    }
    if (sectionsRows.length > 0) {
      await writeFileToDrive(
        path.join(waveDir, 'sections.csv'),
        [SECTIONS_HEADER, ...sectionsRows].join('\n') + '\n'
      );
    }
    await Promise.all(
      Array.from(
        { length: Math.min(DOWNLOAD_COPY_CONCURRENCY, files.length) },
        worker
      )
    );
    if (stoppedBecause) return stopped(stoppedBecause);
    // The new file names, so the folder is complete on the drive.
    await syncFolder(waveDir);
    await syncFolder(expDir);
  } catch (error) {
    // Writing stopped part-way, e.g. the drive was unplugged or is full.
    return stopped(
      (await driveProblem(error, waveDir)) ??
        (error instanceof Error ? error.message : 'Unknown error')
    );
  } finally {
    report(true, true);
  }

  return {
    success: errors.length === 0,
    total: filesDone,
    copied,
    errors,
    savedTo: expDir,
  };
}
