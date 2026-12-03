/**
 * The main process's check of an accession file upload, before anything is saved:
 * the same rules the upload preview applies as the user edits, run again here so a
 * page bug or another caller can't save a file a scan could never match.
 */

import {
  checkAccessionFile,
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

/** Spreadsheet rows start under the header, which is row 1. */
const FIRST_DATA_ROW = 2;

/** Why the upload can't be saved, every problem in one message; null if it can. */
export async function accessionUploadRefusal(
  db: AccessionUploadDbLike,
  accessionData: unknown,
  mappings: unknown
): Promise<string | null> {
  const name = (accessionData as { name?: unknown } | null)?.name;
  if (typeof name !== 'string') return 'The file name must be text.';
  if (!Array.isArray(mappings)) return 'The plant mappings must be a list.';
  const rows: AccessionUploadRow[] = [];
  for (const [i, m] of mappings.entries()) {
    const mapping = m as Partial<UploadedMapping> | null;
    if (
      typeof mapping?.plant_barcode !== 'string' ||
      (mapping.accession_name != null &&
        typeof mapping.accession_name !== 'string')
    ) {
      return 'Each plant mapping needs a text plant barcode and accession name.';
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
  return problems.length === 0
    ? null
    : problems.map((p) => p.message).join(' ');
}
