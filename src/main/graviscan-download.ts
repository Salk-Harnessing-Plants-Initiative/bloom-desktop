/**
 * GraviScan image download: copies one wave of an experiment's images and its
 * metadata CSVs into <downloads>/<experiment name>/wave_N/. Never a whole
 * experiment: the rig's largest is ~2.5 TB, and downloads go to the system disk.
 *
 * - Scans are read DOWNLOAD_BATCH_SIZE at a time, so the main process never
 *   holds a whole experiment (the rig's largest has ~51k scans).
 * - Before anything is written, the files' sizes are added up and compared
 *   with the free space where the download goes, leaving a safety margin.
 *   Downloads go to the system disk, which also holds the app database.
 * - Refused without a wave number, while a scan is running, or while the same
 *   experiment is already downloading.
 * - Progress is reported in bytes, at most every DOWNLOAD_PROGRESS_INTERVAL_MS.
 *
 * The folders, file names and CSVs are the same as the earlier one-query
 * implementation wrote.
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

export const DOWNLOAD_BATCH_SIZE = 500;
export const DOWNLOAD_COPY_CONCURRENCY = 4;
export const DOWNLOAD_PROGRESS_INTERVAL_MS = 250;
const BYTES_PER_GB = 1e9;
/** Always leave at least this much free on the destination disk... */
export const DOWNLOAD_MIN_FREE_BYTES = 20 * BYTES_PER_GB;
/** ...or this fraction of the disk, whichever is larger. */
export const DOWNLOAD_MIN_FREE_FRACTION = 0.1;

export const SCAN_IN_PROGRESS_MESSAGE =
  'A scan is in progress. Download after it finishes.';
export const ALREADY_DOWNLOADING_MESSAGE =
  'This experiment is already downloading.';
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
  downloadsDir: string;
  /** Where a stored image path is on disk now, or null if it can't be found. */
  resolvePath: (storedPath: string) => string | null;
  isScanActive: () => boolean;
  /** Experiment ids with a download running, shared by every call. */
  inFlight: Set<string>;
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
  return {
    success: false,
    total: 0,
    copied: 0,
    errors: [message],
    reason,
    ...extra,
  };
}

async function statfsSpace(dir: string): Promise<DiskSpace> {
  // statfs needs a path that exists. Downloads normally does; if not, use the
  // nearest folder above it, which is on the same disk.
  let target = path.resolve(dir);
  while (!fs.existsSync(target) && path.dirname(target) !== target) {
    target = path.dirname(target);
  }
  const s = await fs.promises.statfs(target);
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

/**
 * Download one wave of an experiment's images, or refuse before writing
 * anything.
 * Returns the same result shape as before, plus `reason` when refused.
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
  if (deps.inFlight.has(params.experimentId)) {
    return refused('already-downloading', ALREADY_DOWNLOADING_MESSAGE);
  }
  if (deps.isScanActive()) {
    return refused('scan-in-progress', SCAN_IN_PROGRESS_MESSAGE);
  }
  deps.inFlight.add(params.experimentId);
  try {
    return await runDownload(deps, params);
  } finally {
    deps.inFlight.delete(params.experimentId);
  }
}

async function runDownload(
  deps: DownloadDeps,
  params: DownloadImagesParams
): Promise<DownloadImagesResult> {
  const { db } = deps;
  const copyFile = deps.copyFile ?? fs.promises.copyFile;
  const now = deps.now ?? Date.now;
  const expDir = path.join(deps.downloadsDir, params.experimentName);

  // The ids of the scans to download, in download order. Ids only, so even a
  // 51k-scan experiment is a small list.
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
  const batches = inBatches(
    idRows.map((row) => row.id),
    DOWNLOAD_BATCH_SIZE
  );

  // Pass 1: how many files, and how many bytes, before writing anything.
  let filesTotal = 0;
  let bytesTotal = 0;
  for (const batch of batches) {
    const rows = await db.graviScan.findMany({
      where: { id: { in: batch } },
      select: { images: { select: { path: true } } },
    });
    const sources = rows
      .flatMap((row) => row.images.map((img) => deps.resolvePath(img.path)))
      .filter((src): src is string => src !== null);
    filesTotal += sources.length;
    const sizes = await Promise.all(sources.map(sizeOf));
    bytesTotal += sizes.reduce((a, b) => a + b, 0);
  }

  const space = await (deps.diskSpace ?? statfsSpace)(deps.downloadsDir);
  const margin = Math.max(
    DOWNLOAD_MIN_FREE_BYTES,
    space.totalBytes * DOWNLOAD_MIN_FREE_FRACTION
  );
  if (bytesTotal > space.freeBytes - margin) {
    return refused(
      'not-enough-space',
      `Not enough disk space: this download needs ${formatGb(bytesTotal)}, ${formatGb(space.freeBytes)} is free and ${formatGb(margin)} must stay free.`,
      { neededBytes: bytesTotal, freeBytes: space.freeBytes }
    );
  }

  // Plates for the plates/sections CSVs and the accession column, read once.
  // GraviScan experiments link them per wave; older experiments have one
  // accession on the experiment itself.
  const waveLinks = await db.graviExperimentWaveMetadata.findMany({
    where: { experiment_id: params.experimentId },
    include: {
      accession: {
        include: { graviPlateAccessions: { include: { sections: true } } },
      },
    },
  });
  const wavePlatesByWave = new Map<number, PlateRow[]>();
  for (const link of waveLinks) {
    wavePlatesByWave.set(link.wave_number, link.accession.graviPlateAccessions);
  }
  const experiment = await db.experiment.findUnique({
    where: { id: params.experimentId },
    select: {
      accession: {
        select: { graviPlateAccessions: { include: { sections: true } } },
      },
    },
  });
  const legacyPlates: PlateRow[] =
    experiment?.accession?.graviPlateAccessions ?? [];

  // Progress, in bytes, at most every DOWNLOAD_PROGRESS_INTERVAL_MS.
  let filesDone = 0;
  let bytesDone = 0;
  let copied = 0;
  const errors: string[] = [];
  let lastReport = -Infinity;
  const report = (force: boolean) => {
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
    });
  };

  const copyAll = async (files: { src: string; dest: string }[]) => {
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const file = files[next++];
        const size = await sizeOf(file.src);
        try {
          await copyFile(file.src, file.dest);
          copied++;
        } catch (err) {
          errors.push(
            `${path.basename(file.src)}: ${err instanceof Error ? err.message : 'Copy failed'}`
          );
        }
        filesDone++;
        bytesDone += size;
        report(false);
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(DOWNLOAD_COPY_CONCURRENCY, files.length) },
        worker
      )
    );
  };

  // Pass 2: write each wave's CSVs as its scans arrive, and copy each batch's
  // files before reading the next batch.
  report(true);
  let waveNumber: number | null = null;
  let waveDir = '';
  let wavePlates: PlateRow[] = [];

  const startWave = async (wave: number) => {
    waveNumber = wave;
    waveDir = path.join(expDir, `wave_${wave}`);
    wavePlates = wavePlatesByWave.get(wave) ?? legacyPlates;
    await fs.promises.mkdir(waveDir, { recursive: true });
    await fs.promises.writeFile(
      path.join(waveDir, 'metadata.csv'),
      META_HEADER + '\n',
      'utf-8'
    );
    // plates/sections only when there's data, so analysts don't get empty
    // files.
    const platesRows: string[] = [];
    const sectionsRows: string[] = [];
    for (const plate of wavePlates) {
      platesRows.push(
        [
          csvCell(params.experimentName),
          csvCell(wave),
          csvCell(plate.plate_id),
          csvCell(plate.accession),
          csvCell(isoDay(plate.transplant_date)),
          csvCell(plate.custom_note),
        ].join(',')
      );
      for (const section of plate.sections ?? []) {
        sectionsRows.push(
          [
            csvCell(params.experimentName),
            csvCell(wave),
            csvCell(plate.plate_id),
            csvCell(section.plate_section_id),
            csvCell(section.plant_qr),
            csvCell(section.medium),
          ].join(',')
        );
      }
    }
    if (platesRows.length > 0) {
      await fs.promises.writeFile(
        path.join(waveDir, 'plates.csv'),
        [PLATES_HEADER, ...platesRows].join('\n') + '\n',
        'utf-8'
      );
    }
    if (sectionsRows.length > 0) {
      await fs.promises.writeFile(
        path.join(waveDir, 'sections.csv'),
        [SECTIONS_HEADER, ...sectionsRows].join('\n') + '\n',
        'utf-8'
      );
    }
  };

  for (const batch of batches) {
    const scans = await db.graviScan.findMany({
      where: { id: { in: batch } },
      select: {
        id: true,
        wave_number: true,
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
    const files: { src: string; dest: string }[] = [];
    let metaRows: string[] = [];
    const flushRows = async () => {
      if (metaRows.length === 0) return;
      await fs.promises.appendFile(
        path.join(waveDir, 'metadata.csv'),
        metaRows.join('\n') + '\n',
        'utf-8'
      );
      metaRows = [];
    };

    for (const id of batch) {
      const scan = byId.get(id);
      if (!scan) continue; // deleted since the ids were read
      if (scan.wave_number !== waveNumber) {
        await flushRows();
        await startWave(scan.wave_number);
      }
      const accession =
        wavePlates.find((p) => p.plate_id === scan.plate_barcode)?.accession ??
        '';
      for (const img of scan.images) {
        const src = deps.resolvePath(img.path);
        if (!src) continue;
        const filename = path.basename(src);
        files.push({ src, dest: path.join(waveDir, filename) });
        metaRows.push(
          [
            csvCell(params.experimentName),
            csvCell(scan.wave_number),
            csvCell(scan.plate_barcode),
            csvCell(scan.plate_index),
            csvCell(scan.grid_mode),
            csvCell(scan.capture_date.toISOString()),
            csvCell(accession),
            csvCell(isoDay(scan.transplant_date)),
            csvCell(scan.custom_note),
            csvCell(filename),
          ].join(',')
        );
      }
    }
    await flushRows();
    await copyAll(files);
  }
  report(true);

  return {
    success: errors.length === 0,
    total: filesDone,
    copied,
    errors,
    savedTo: expDir,
  };
}
