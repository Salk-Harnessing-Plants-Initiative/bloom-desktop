/**
 * A CylinderScan experiment's accession file must have plants (#550).
 *
 * With an empty file, every barcode passed Capture Scan's check and scans were
 * saved with no accession, which Bloom then refused. GraviScan experiments link
 * metadata files through the same `accession_id`; those have no plant mappings
 * by design, so they are not checked.
 */

export const EMPTY_ACCESSION_MESSAGE =
  'This accession file has no plants. Upload the spreadsheet on the Accessions page, then attach it.';

const CHECKED_TYPE = 'cylinderscan';

export interface ExperimentAccessionDbLike {
  plantAccessionMappings: {
    count(args: { where: { accession_file_id: string } }): Promise<number>;
  };
}

/** The error to return, or null when the accession file may be linked. */
export async function emptyAccessionError(
  db: ExperimentAccessionDbLike,
  experimentType: string | null | undefined,
  accessionId: string | null | undefined
): Promise<string | null> {
  if (!accessionId || (experimentType ?? CHECKED_TYPE) !== CHECKED_TYPE) {
    return null;
  }
  const plants = await db.plantAccessionMappings.count({
    where: { accession_file_id: accessionId },
  });
  return plants === 0 ? EMPTY_ACCESSION_MESSAGE : null;
}

/** The accession file a create request links, given either way Prisma accepts. */
export function createdAccessionId(data: {
  accession_id?: string | null;
  accession?: { connect?: { id?: string } };
}): string | undefined {
  return data.accession?.connect?.id ?? data.accession_id ?? undefined;
}
