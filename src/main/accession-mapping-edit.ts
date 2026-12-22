/**
 * Editing a plant's row in an accession file after upload. A plant can be changed
 * only until its barcode has a scan: a non-deleted scan, with the same barcode
 * ignoring case, in an experiment that uses this file. That scan already saved the
 * accession name, so changing the row then would make the file disagree with it.
 * Edits follow the upload rules: barcode characters, nothing blank, and no barcode
 * twice in the same file, ignoring case. A barcode also can't change to one that already
 * has scans, nor while it, or the barcode it would become, has plant dates in a wave of
 * an experiment using the file. An old row's barcode is checked only when it changes.
 */

import type { IpcMain } from 'electron';
import type { DatabaseResponse } from '../types/database';
import { BARCODE_PATTERN } from '../utils/accession-file-rules';

/** How many non-deleted scans of experiments using a file have this barcode. */
const SCANS_OF_BARCODE_SQL = `
SELECT COUNT(*) AS "scans"
FROM "Scan" s JOIN "Experiment" e ON e."id" = s."experiment_id"
WHERE e."accession_id" = ? AND s."deleted" = 0 AND lower(s."plant_id") = lower(?)`;

/**
 * The first wave, in an experiment using a file, where a barcode has its own plant
 * dates. In a wave whose dates are per plant they are set before the first scan, and
 * they are keyed by barcode, so the barcode can't change once they exist.
 */
const WAVE_WITH_PLANT_DATES_SQL = `
SELECT w."wave_number" AS "wave"
FROM "CylinderPlant" p
JOIN "CylinderWave" w ON w."id" = p."wave_id"
JOIN "Experiment" e ON e."id" = w."experiment_id"
WHERE e."accession_id" = ? AND lower(p."plant_barcode") = lower(?)
ORDER BY w."wave_number" LIMIT 1`;

/** Every scanned barcode of a file, lowercase. */
const SCANNED_BARCODES_SQL = `
SELECT DISTINCT lower(s."plant_id") AS "barcode"
FROM "Scan" s JOIN "Experiment" e ON e."id" = s."experiment_id"
WHERE e."accession_id" = ? AND s."deleted" = 0`;

interface MappingRow {
  id: string;
  plant_barcode: string;
  accession_name: string | null;
  accession_file_id: string;
}

/** The part of the Prisma client used here (also the transaction client). */
export interface AccessionMappingDbLike {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  plantAccessionMappings: {
    findUnique(args: { where: { id: string } }): Promise<MappingRow | null>;
    findMany(args: {
      where: { accession_file_id: string; NOT: { id: string } };
      select: { plant_barcode: true };
    }): Promise<Array<{ plant_barcode: string }>>;
    update(args: {
      where: { id: string };
      data: { plant_barcode: string; accession_name: string };
    }): Promise<MappingRow>;
  };
}

export interface AccessionMappingTxDbLike extends AccessionMappingDbLike {
  $transaction<T>(fn: (tx: AccessionMappingDbLike) => Promise<T>): Promise<T>;
}

export interface MappingEdit {
  plant_barcode?: string;
  accession_name?: string;
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'Unknown error';

/** Thrown inside the transaction to refuse an edit with a message for the user. */
class EditRefused extends Error {}

/** Barcodes with scans in experiments using this file, lowercase. */
export async function listScannedBarcodes(
  deps: { db: AccessionMappingDbLike },
  fileIdInput: unknown
): Promise<DatabaseResponse<string[]>> {
  if (typeof fileIdInput !== 'string' || fileIdInput === '') {
    return { success: false, error: 'accessionId must be a non-empty string' };
  }
  try {
    const rows = await deps.db.$queryRawUnsafe<Array<{ barcode: string }>>(
      SCANNED_BARCODES_SQL,
      fileIdInput
    );
    return { success: true, data: rows.map((r) => r.barcode) };
  } catch (error) {
    console.error(
      '[AccessionMappings] Failed to list scanned barcodes:',
      error
    );
    return { success: false, error: errorText(error) };
  }
}

/** Reads the edit from the renderer, or says why it can't be one. */
function readEdit(data: unknown): MappingEdit | string {
  const edit = data as MappingEdit | null;
  if (!edit || typeof edit !== 'object') return 'The change must be an object.';
  const { plant_barcode, accession_name } = edit;
  if (plant_barcode === undefined && accession_name === undefined) {
    return 'Nothing to change.';
  }
  if (
    (plant_barcode !== undefined && typeof plant_barcode !== 'string') ||
    (accession_name !== undefined && typeof accession_name !== 'string')
  ) {
    return 'The plant barcode and accession name must be text.';
  }
  return { plant_barcode, accession_name };
}

/** Changes one plant's row, unless its barcode has been scanned or the change breaks the rules. */
export async function updateAccessionMapping(
  deps: { db: AccessionMappingTxDbLike },
  mappingIdInput: unknown,
  data: unknown
): Promise<DatabaseResponse<MappingRow>> {
  if (typeof mappingIdInput !== 'string' || mappingIdInput === '') {
    return { success: false, error: 'mappingId must be a non-empty string' };
  }
  const mappingId = mappingIdInput;
  const edit = readEdit(data);
  if (typeof edit === 'string') return { success: false, error: edit };
  try {
    const updated = await deps.db.$transaction(async (tx) => {
      const mapping = await tx.plantAccessionMappings.findUnique({
        where: { id: mappingId },
      });
      if (!mapping)
        throw new EditRefused('That plant is no longer in the file.');

      const scansOf = async (b: string) => {
        const [{ scans }] = await tx.$queryRawUnsafe<
          Array<{ scans: number | bigint }>
        >(SCANS_OF_BARCODE_SQL, mapping.accession_file_id, b);
        return Number(scans);
      };
      if ((await scansOf(mapping.plant_barcode)) > 0) {
        throw new EditRefused(
          `${mapping.plant_barcode} has been scanned, so its row can't be changed: its scans already saved its accession.`
        );
      }

      const barcode = (edit.plant_barcode ?? mapping.plant_barcode).trim();
      const accession = (
        edit.accession_name ??
        mapping.accession_name ??
        ''
      ).trim();
      // An old row's barcode is checked only when it is being changed, so a row
      // uploaded before these rules can still have its accession fixed.
      if (edit.plant_barcode !== undefined && barcode === '')
        throw new EditRefused("The plant barcode can't be empty.");
      if (edit.plant_barcode !== undefined && !BARCODE_PATTERN.test(barcode)) {
        throw new EditRefused(
          'Plant barcodes can only use letters, digits, - and _, or a scan could never match them.'
        );
      }
      if (accession === '') {
        throw new EditRefused("The accession name can't be empty.");
      }
      if (barcode.toLowerCase() !== mapping.plant_barcode.toLowerCase()) {
        const others = await tx.plantAccessionMappings.findMany({
          where: {
            accession_file_id: mapping.accession_file_id,
            NOT: { id: mappingId },
          },
          select: { plant_barcode: true },
        });
        if (
          others.some(
            (o) => o.plant_barcode.toLowerCase() === barcode.toLowerCase()
          )
        ) {
          throw new EditRefused(`${barcode} is already in this file.`);
        }
        if ((await scansOf(barcode)) > 0) {
          throw new EditRefused(
            `${barcode} already has scans in an experiment using this file, so another plant can't take that barcode.`
          );
        }
      }
      if (barcode !== mapping.plant_barcode) {
        const waveOf = async (b: string) => {
          const [found] = await tx.$queryRawUnsafe<Array<{ wave: number }>>(
            WAVE_WITH_PLANT_DATES_SQL,
            mapping.accession_file_id,
            b
          );
          return found ? Number(found.wave) : null;
        };
        const oldWave = await waveOf(mapping.plant_barcode);
        if (oldWave !== null) {
          throw new EditRefused(
            `${mapping.plant_barcode} already has dates in wave ${oldWave}, so its barcode can't be changed.`
          );
        }
        const newWave = await waveOf(barcode);
        if (newWave !== null) {
          throw new EditRefused(
            `${barcode} already has dates in wave ${newWave}, so another plant can't take that barcode.`
          );
        }
      }
      return tx.plantAccessionMappings.update({
        where: { id: mappingId },
        data: { plant_barcode: barcode, accession_name: accession },
      });
    });
    return { success: true, data: updated };
  } catch (error) {
    if (error instanceof EditRefused) {
      return { success: false, error: error.message };
    }
    console.error('[AccessionMappings] Failed to update a plant:', error);
    return { success: false, error: errorText(error) };
  }
}

export function registerAccessionMappingHandlers(deps: {
  ipcMain: Pick<IpcMain, 'handle'>;
  db: AccessionMappingTxDbLike;
}): void {
  deps.ipcMain.handle(
    'db:accessions:scannedBarcodes',
    (_event, accessionId: unknown) => listScannedBarcodes(deps, accessionId)
  );
}
