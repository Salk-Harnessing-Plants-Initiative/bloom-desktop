/** One data row of an uploaded sheet, as the upload preview holds it. */
export interface SheetRow {
  /** The row's number in the spreadsheet (the header is row 1), kept after deletes. */
  row: number;
  cells: string[];
}
