/**
 * Before an accession file is attached to an experiment, what it would change: the file
 * the experiment uses now, how many plants it has scanned, and which of them the new
 * file leaves out. Attaching only switches the file used for future scans; saved scans
 * keep their accessions and no file is deleted, but the page warns before a switch.
 */

import type { IpcMain } from 'electron';
import type { DatabaseResponse } from '../types/database';
import type { AttachSwitchCheck } from '../types/experiment-attach';

const CURRENT_FILE_SQL = `
SELECT a."id" AS "id", a."name" AS "name"
FROM "Experiment" e JOIN "Accessions" a ON a."id" = e."accession_id"
WHERE e."id" = ?`;

/** Each scanned plant of an experiment once, ignoring case. */
const SCANNED_PLANTS_SQL = `
SELECT MIN(s."plant_id") AS "barcode"
FROM "Scan" s
WHERE s."experiment_id" = ? AND s."deleted" = 0
GROUP BY lower(s."plant_id")`;

const FILE_BARCODES_SQL = `
SELECT lower("plant_barcode") AS "barcode"
FROM "PlantAccessionMappings" WHERE "accession_file_id" = ?`;

/** The part of the Prisma client used here, so tests can pass a fake. */
export interface ExperimentAttachDbLike {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
}

/** What attaching `accessionId` to `experimentId` would change. */
export async function checkAttachSwitch(
  deps: { db: ExperimentAttachDbLike },
  experimentId: unknown,
  accessionId: unknown
): Promise<DatabaseResponse<AttachSwitchCheck>> {
  if (
    typeof experimentId !== 'string' ||
    experimentId === '' ||
    typeof accessionId !== 'string' ||
    accessionId === ''
  ) {
    return {
      success: false,
      error: 'experimentId and accessionId must be non-empty strings',
    };
  }
  try {
    const [current] = await deps.db.$queryRawUnsafe<
      Array<{ id: string; name: string }>
    >(CURRENT_FILE_SQL, experimentId);
    const scanned = await deps.db.$queryRawUnsafe<Array<{ barcode: string }>>(
      SCANNED_PLANTS_SQL,
      experimentId
    );
    const inNewFile = new Set(
      (
        await deps.db.$queryRawUnsafe<Array<{ barcode: string }>>(
          FILE_BARCODES_SQL,
          accessionId
        )
      ).map((r) => r.barcode)
    );
    const missingPlants = scanned
      .map((r) => r.barcode)
      .filter((b) => !inNewFile.has(b.toLowerCase()))
      .sort((a, b) => a.localeCompare(b));
    return {
      success: true,
      data: {
        currentFile: current ? { id: current.id, name: current.name } : null,
        scannedPlants: scanned.length,
        missingPlants,
      },
    };
  } catch (error) {
    console.error('[ExperimentAttach] Failed to check the switch:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

export function registerExperimentAttachHandlers(deps: {
  ipcMain: Pick<IpcMain, 'handle'>;
  db: ExperimentAttachDbLike;
}): void {
  deps.ipcMain.handle(
    'db:experiments:checkAttachSwitch',
    (_event, experimentId: unknown, accessionId: unknown) =>
      checkAttachSwitch(deps, experimentId, accessionId)
  );
}
