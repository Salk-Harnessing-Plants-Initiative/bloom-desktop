/**
 * The upload preview: every row of the sheet, the chosen Plant ID and Accession columns
 * highlighted and editable in place, cells with a problem outlined in red with the
 * reason, and the problems listed above. Edits change only what is uploaded, not the
 * Excel file on disk.
 */

import { useState } from 'react';
import {
  type AccessionFileProblem,
  type AccessionFileProblemKind,
} from '../../utils/accession-file-rules';

/** Spreadsheet rows start under the header, which is row 1. */
const FIRST_DATA_ROW = 2;

interface AccessionUploadPreviewProps {
  columns: string[];
  data: string[][];
  /** Index of the chosen Plant ID column, or -1. */
  plantIdIndex: number;
  /** Index of the chosen Accession column, or -1. */
  accessionIndex: number;
  problems: AccessionFileProblem[];
  onEditCell: (rowIndex: number, colIndex: number, value: string) => void;
  disabled?: boolean;
}

/** Why a barcode or accession cell is marked, by problem kind. */
const CELL_REASON: Partial<Record<AccessionFileProblemKind, string>> = {
  'barcode-characters': 'Only letters, digits, - and _',
  'duplicate-barcode': 'Appears more than once',
  'half-filled': 'Needs both a plant barcode and an accession name',
};

/** Spreadsheet row → reason, for the barcode and the accession cells. */
function cellReasons(
  problems: AccessionFileProblem[],
  data: string[][],
  plantIdIndex: number,
  accessionIndex: number
) {
  const barcode = new Map<number, string>();
  const accession = new Map<number, string>();
  for (const p of problems) {
    const reason = CELL_REASON[p.kind];
    if (!reason) continue;
    for (const row of p.rows) {
      if (p.kind !== 'half-filled') {
        barcode.set(row, reason);
        continue;
      }
      // Mark whichever of the two is empty.
      const cells = data[row - FIRST_DATA_ROW] ?? [];
      if (!(cells[plantIdIndex] ?? '').trim()) barcode.set(row, reason);
      if (!(cells[accessionIndex] ?? '').trim()) accession.set(row, reason);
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
  disabled = false,
}: AccessionUploadPreviewProps) {
  const [editing, setEditing] = useState<{ row: number; col: number } | null>(
    null
  );
  const [draft, setDraft] = useState('');
  const reasons = cellReasons(problems, data, plantIdIndex, accessionIndex);

  const columnClass = (col: number) =>
    col === plantIdIndex
      ? 'bg-green-200'
      : col === accessionIndex
        ? 'bg-lime-200'
        : '';
  const columnLabel = (col: number) =>
    col === plantIdIndex
      ? '🌱 Plant ID'
      : col === accessionIndex
        ? '🏷️ Accession'
        : null;
  const editable = (col: number) =>
    !disabled && (col === plantIdIndex || col === accessionIndex);

  const startEdit = (row: number, col: number) => {
    setEditing({ row, col });
    setDraft(data[row]?.[col] ?? '');
  };
  const finishEdit = (save: boolean) => {
    if (editing && save) onEditCell(editing.row, editing.col, draft);
    setEditing(null);
  };

  return (
    <div className="space-y-3">
      {problems.length > 0 && (
        <div
          className="rounded-md border border-red-200 bg-red-50 p-3"
          data-testid="upload-problems"
        >
          <p className="mb-1 text-sm font-medium text-red-700">
            Fix these before uploading. You can edit the highlighted cells
            below:
          </p>
          <ul className="list-disc space-y-0.5 pl-5 text-sm text-red-700">
            {problems.map((p) => (
              <li key={p.kind + p.message}>{p.message}</li>
            ))}
          </ul>
        </div>
      )}

      <div
        data-testid="preview-table"
        className="max-h-96 overflow-auto rounded-md border border-gray-200"
      >
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 bg-gray-100">
            <tr>
              <th className="border-b px-2 py-2 text-left text-xs font-medium text-gray-500">
                Row
              </th>
              {columns.map((col, colIndex) => {
                const label = columnLabel(colIndex);
                return (
                  <th
                    key={colIndex}
                    className={`border-b px-3 py-2 text-left font-medium text-gray-700 ${columnClass(colIndex)}`}
                  >
                    {col}
                    {label && (
                      <span className="ml-2 text-xs font-normal">{label}</span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {data.map((cells, rowIndex) => {
              const row = rowIndex + FIRST_DATA_ROW;
              return (
                <tr key={rowIndex} className="even:bg-gray-50">
                  <td className="border-b border-gray-100 px-2 py-2 text-xs text-gray-500">
                    {row}
                  </td>
                  {columns.map((_, colIndex) => {
                    const reason =
                      colIndex === plantIdIndex
                        ? reasons.barcode.get(row)
                        : colIndex === accessionIndex
                          ? reasons.accession.get(row)
                          : undefined;
                    const isEditing =
                      editing?.row === rowIndex && editing.col === colIndex;
                    return (
                      <td
                        key={colIndex}
                        title={reason}
                        data-testid={
                          editable(colIndex)
                            ? `cell-${row}-${colIndex === plantIdIndex ? 'barcode' : 'accession'}`
                            : undefined
                        }
                        onClick={() =>
                          editable(colIndex) &&
                          !isEditing &&
                          startEdit(rowIndex, colIndex)
                        }
                        className={`border-b border-gray-100 px-3 py-2 ${columnClass(colIndex)} ${
                          reason
                            ? 'outline outline-2 -outline-offset-2 outline-red-500'
                            : ''
                        } ${editable(colIndex) ? 'cursor-text' : ''}`}
                      >
                        {isEditing ? (
                          <input
                            autoFocus
                            aria-label={`Row ${row} ${colIndex === plantIdIndex ? 'plant barcode' : 'accession'}`}
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            onBlur={() => finishEdit(true)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') finishEdit(true);
                              if (e.key === 'Escape') finishEdit(false);
                            }}
                            className="w-full rounded border border-gray-300 px-1 py-0.5 text-sm"
                          />
                        ) : (
                          cells[colIndex] || ''
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-500">
        Showing all {data.length} rows. Click a Plant ID or Accession cell to
        fix it; your edits are uploaded, the Excel file is not changed. Keep
        barcode columns formatted as Text in Excel so leading zeros aren&apos;t
        lost.
      </p>
    </div>
  );
}
