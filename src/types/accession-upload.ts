/** One data row of an uploaded sheet, as the upload preview holds it. */
export interface SheetRow {
  /** The row's number in the spreadsheet, as Excel shows it, kept after deletes. */
  row: number;
  cells: string[];
  /**
   * Columns whose cell is a plain number in Excel (General format), so a barcode there
   * may have lost its leading zeros. Left out when there are none.
   */
  numberColumns?: number[];
}
