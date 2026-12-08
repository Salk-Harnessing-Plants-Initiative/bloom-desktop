/**
 * A note above the upload preview naming the rows whose barcode is a number in Excel
 * read without a leading 0: if the barcode should start with 0, the zeros are already
 * gone from the file (#523). Formatting the cells as Text afterwards doesn't bring
 * them back; they have to be typed again. It only warns; the upload is still allowed.
 */

import { useMemo } from 'react';
import type { SheetRow } from '../../types/accession-upload';
import { describeRows } from '../../utils/accession-file-rules';

interface AccessionNumberBarcodeNoteProps {
  data: SheetRow[];
  /** Index of the chosen Plant ID column, or -1. */
  plantIdIndex: number;
}

export function AccessionNumberBarcodeNote({
  data,
  plantIdIndex,
}: AccessionNumberBarcodeNoteProps) {
  const rows = useMemo(
    () =>
      plantIdIndex === -1
        ? []
        : data
            .filter((r) => r.numberColumns?.includes(plantIdIndex))
            .map((r) => r.row),
    [data, plantIdIndex]
  );
  if (rows.length === 0) return null;
  return (
    <p
      data-testid="number-barcode-note"
      role="status"
      className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
    >
      {describeRows(rows, true)}: barcode is a number in Excel, so a leading 0
      would be lost. If it should start with 0, format the column as Text, type
      those barcodes again, and upload the file again.
    </p>
  );
}
