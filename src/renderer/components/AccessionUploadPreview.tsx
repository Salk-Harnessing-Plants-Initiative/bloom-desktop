/**
 * The upload preview: the sheet in pages of 100 rows with the pager above, the chosen
 * Plant ID and Accession columns highlighted and editable in place, cells with a
 * problem outlined in red with the reason, and the problems listed above with links to
 * their rows, with a note above them naming barcodes stored as numbers in Excel. Rows can be deleted. Edits and deletes change only what is uploaded, not
 * the Excel file. Every row is checked, whatever page is shown.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SheetRow } from '../../types/accession-upload';
import {
  type AccessionFileProblem,
  type AccessionFileProblemKind,
} from '../../utils/accession-file-rules';
import { AccessionNumberBarcodeNote } from './AccessionNumberBarcodeNote';
import { AccessionPreviewPager } from './AccessionPreviewPager';
import { AccessionPreviewRow, columnClass } from './AccessionPreviewRow';
import { AccessionUploadProblems } from './AccessionUploadProblems';

const ROWS_PER_PAGE = 100;

interface AccessionUploadPreviewProps {
  columns: string[];
  data: SheetRow[];
  /** Index of the chosen Plant ID column, or -1. */
  plantIdIndex: number;
  /** Index of the chosen Accession column, or -1. */
  accessionIndex: number;
  problems: AccessionFileProblem[];
  onEditCell: (row: number, colIndex: number, value: string) => void;
  onDeleteRows: (rows: number[]) => void;
  disabled?: boolean;
}

/** Why a barcode or accession cell is marked, by problem kind. */
const CELL_REASON: Partial<Record<AccessionFileProblemKind, string>> = {
  'barcode-characters': 'Only letters, digits, - and _',
  'duplicate-barcode': 'Duplicate barcode',
  'blank-rows': 'Blank row',
  'missing-accession': 'Missing',
  'missing-barcode': 'Missing',
  'barcode-excel-error': 'Excel error',
  'accession-excel-error': 'Excel error',
};

/** Which cells a problem marks: the barcode, the accession, or both. */
const MARKS: Partial<
  Record<AccessionFileProblemKind, { barcode: boolean; accession: boolean }>
> = {
  'blank-rows': { barcode: true, accession: true },
  'missing-accession': { barcode: false, accession: true },
  'accession-excel-error': { barcode: false, accession: true },
};

/**
 * Spreadsheet row → reason, for the barcode and the accession cells. A cell with two
 * problems (bad characters and a duplicate) gives both: "…; Duplicate barcode".
 */
function cellReasons(problems: AccessionFileProblem[]) {
  const barcode = new Map<number, string>();
  const accession = new Map<number, string>();
  const add = (cells: Map<number, string>, row: number, reason: string) => {
    const before = cells.get(row);
    cells.set(row, before ? `${before}; ${reason}` : reason);
  };
  for (const p of problems) {
    const reason = CELL_REASON[p.kind];
    if (!reason) continue;
    const marks = MARKS[p.kind] ?? { barcode: true, accession: false };
    for (const row of p.rows) {
      if (marks.barcode) add(barcode, row, reason);
      if (marks.accession) add(accession, row, reason);
    }
  }
  return { barcode, accession };
}

export function AccessionUploadPreview({
  columns,
  data,
  plantIdIndex,
  accessionIndex,
  problems,
  onEditCell,
  onDeleteRows,
  disabled = false,
}: AccessionUploadPreviewProps) {
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<{ row: number; col: number } | null>(
    null
  );
  // The row last opened from a problem link, and a count of those clicks, so a second
  // click on the same link scrolls back to it.
  const [jumpedTo, setJumpedTo] = useState<{ row: number; n: number } | null>(
    null
  );
  const tableRef = useRef<HTMLDivElement>(null);

  const pageCount = Math.max(1, Math.ceil(data.length / ROWS_PER_PAGE));
  // A delete can empty the last page; show the one before.
  const current = Math.min(page, pageCount - 1);

  const indexByRow = useMemo(
    () => new Map(data.map((r, i) => [r.row, i])),
    [data]
  );
  const reasons = useMemo(() => cellReasons(problems), [problems]);
  const problemRows = useMemo(
    () => new Set(problems.flatMap((p) => p.rows)),
    [problems]
  );
  // The highlight goes once the row has no problem left, however it was fixed, and
  // doesn't come back if the row breaks again: only a link click highlights a row.
  const highlighted =
    jumpedTo && problemRows.has(jumpedTo.row) ? jumpedTo.row : null;
  useEffect(() => {
    if (jumpedTo && !problemRows.has(jumpedTo.row)) setJumpedTo(null);
  }, [jumpedTo, problemRows]);
  const problemsByPage = useMemo(() => {
    const byPage = new Map<number, number>();
    for (const row of problemRows) {
      const index = indexByRow.get(row);
      if (index === undefined) continue;
      const p = Math.floor(index / ROWS_PER_PAGE);
      byPage.set(p, (byPage.get(p) ?? 0) + 1);
    }
    return byPage;
  }, [problemRows, indexByRow]);

  const startEdit = useCallback(
    (row: number, col: number) => setEditing({ row, col }),
    []
  );
  const commit = useCallback(
    (row: number, col: number, value: string | null) => {
      setEditing(null);
      if (value === null) return;
      onEditCell(row, col, value);
    },
    [onEditCell]
  );
  const deleteRow = useCallback(
    (row: number) => onDeleteRows([row]),
    [onDeleteRows]
  );
  const jump = (row: number) => {
    const index = indexByRow.get(row);
    if (index === undefined) return;
    setPage(Math.floor(index / ROWS_PER_PAGE));
    setJumpedTo((j) => ({ row, n: (j?.n ?? 0) + 1 }));
  };

  // Every page opens at its first row. Declared before the jump below, so a link to a
  // row on another page still ends at that row.
  useEffect(() => {
    if (tableRef.current) tableRef.current.scrollTop = 0;
  }, [current]);

  // Scroll to the row on every link click, also a second click on the same row.
  useEffect(() => {
    if (!jumpedTo) return;
    tableRef.current
      ?.querySelector(`[data-testid="preview-row-${jumpedTo.row}"]`)
      ?.scrollIntoView?.({ block: 'center' });
  }, [jumpedTo]);

  const columnLabel = (col: number) =>
    col === plantIdIndex
      ? '🌱 Plant ID'
      : col === accessionIndex
        ? '🏷️ Accession'
        : null;
  const pageRows = data.slice(
    current * ROWS_PER_PAGE,
    (current + 1) * ROWS_PER_PAGE
  );

  return (
    <div className="space-y-3">
      <AccessionNumberBarcodeNote data={data} plantIdIndex={plantIdIndex} />
      <AccessionUploadProblems
        problems={problems}
        onJump={jump}
        onDeleteRows={onDeleteRows}
        disabled={disabled}
      />

      <AccessionPreviewPager
        page={current}
        pageCount={pageCount}
        rowsPerPage={ROWS_PER_PAGE}
        totalRows={data.length}
        problemsByPage={problemsByPage}
        onPage={setPage}
      />
      {/* A box sized to the window, so both scrollbars stay in view on a wide sheet and
          the column headings stay at the top. */}
      <div
        ref={tableRef}
        data-testid="preview-table"
        className="max-h-[70vh] overflow-auto rounded-md border border-gray-200"
      >
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 z-10 bg-gray-100">
            <tr>
              <th className="border-b px-2 py-2 text-left text-xs font-medium text-gray-500">
                Row
              </th>
              {columns.map((col, colIndex) => {
                const label = columnLabel(colIndex);
                return (
                  <th
                    key={colIndex}
                    className={`border-b px-3 py-2 text-left font-medium text-gray-700 ${columnClass(colIndex, plantIdIndex, accessionIndex)}`}
                  >
                    {col}
                    {label && (
                      <span className="ml-2 text-xs font-normal">{label}</span>
                    )}
                  </th>
                );
              })}
              <th className="border-b px-2 py-2">
                <span className="sr-only">Delete</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((sheetRow) => (
              <AccessionPreviewRow
                key={sheetRow.row}
                sheetRow={sheetRow}
                columnCount={columns.length}
                plantIdIndex={plantIdIndex}
                accessionIndex={accessionIndex}
                barcodeReason={reasons.barcode.get(sheetRow.row)}
                accessionReason={reasons.accession.get(sheetRow.row)}
                editingCol={editing?.row === sheetRow.row ? editing.col : null}
                highlighted={highlighted === sheetRow.row}
                disabled={disabled}
                onStartEdit={startEdit}
                onCommit={commit}
                onDelete={deleteRow}
              />
            ))}
          </tbody>
        </table>
      </div>
      <ul
        data-testid="preview-help"
        className="space-y-0.5 text-xs text-gray-500"
      >
        <li>
          Click a Plant ID or Accession cell to fix it, or × to leave a row out.
        </li>
        <li>Your edits are uploaded; the Excel file is not changed.</li>
        <li>To start over, press Cancel and choose the file again.</li>
        <li>
          Keep barcode columns formatted as Text in Excel so leading zeros
          aren&apos;t lost.
        </li>
      </ul>
    </div>
  );
}
