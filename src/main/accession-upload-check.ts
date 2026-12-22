/**
 * The main process's check of an accession file upload, before anything is saved:
 * the same rules the upload preview applies as the user edits, run again here so a
 * page bug or another caller can't save a file a scan could never match.
 */

import {
  checkAccessionFile,
  FIRST_DATA_ROW,
  uploadableMappings,
  type AccessionUploadRow,
} from '../utils/accession-file-rules';

/** The part of the Prisma client used here, so tests can pass a fake. */
export interface AccessionUploadDbLike {
  accessions: {
    findMany(args: {
      select: { name: true };
    }): Promise<Array<{ name: string }>>;
  };
}

/** A mapping as the page sends it; `row` is the spreadsheet row, when known. */
export interface UploadedMapping {
  plant_barcode: string;
  accession_name?: string | null;
  row?: number;
}

/** Either why the upload can't be saved, or exactly what to save. */
export type CheckedAccessionUpload =
  | { error: string }
  | { name: string; mappings: AccessionUploadRow[] };

/**
 * Checks an upload. A refusal names every problem in one message; otherwise the
 * trimmed name and rows are returned, so the caller saves exactly what was checked.
 */
export async function checkAccessionUpload(
  db: AccessionUploadDbLike,
  accessionData: unknown,
  mappings: unknown
): Promise<CheckedAccessionUpload> {
  const name = (accessionData as { name?: unknown } | null)?.name;
  if (typeof name !== 'string') return { error: 'The file name must be text.' };
  if (!Array.isArray(mappings)) {
    return { error: 'The plant mappings must be a list.' };
  }
  const rows: AccessionUploadRow[] = [];
  for (const [i, m] of mappings.entries()) {
    const mapping = m as Partial<UploadedMapping> | null;
    if (
      typeof mapping?.plant_barcode !== 'string' ||
      (mapping.accession_name != null &&
        typeof mapping.accession_name !== 'string')
    ) {
      return {
        error:
          'Each plant mapping needs a text plant barcode and accession name.',
      };
    }
    rows.push({
      row: typeof mapping.row === 'number' ? mapping.row : i + FIRST_DATA_ROW,
      plant_barcode: mapping.plant_barcode,
      accession_name: mapping.accession_name ?? '',
    });
  }
  const existing = await db.accessions.findMany({ select: { name: true } });
  const problems = checkAccessionFile({
    fileName: name,
    rows,
    existingNames: existing.map((a) => a.name),
  });
  if (problems.length > 0) {
    return { error: problems.map((p) => p.message).join(' ') };
  }
  return { name: name.trim(), mappings: uploadableMappings(rows) };
}
