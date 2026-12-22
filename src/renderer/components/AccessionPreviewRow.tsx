/**
 * One row of the upload preview. It is memoised, and an edit's draft lives in the
 * cell being edited, so typing or fixing a cell draws only that row again.
 */

import { memo, useRef, useState } from 'react';
import type { SheetRow } from '../../types/accession-upload';

export const columnClass = (
  col: number,
  plantIdIndex: number,
  accessionIndex: number
) =>
  col === plantIdIndex
    ? 'bg-green-200'
    : col === accessionIndex
      ? 'bg-lime-200'
      : '';

/** An open cell editor: Enter or leaving saves, Escape cancels. */
function CellEditor({
  initial,
  label,
  onDone,
}: {
  initial: string;
  label: string;
  onDone: (value: string | null) => void;
}) {
  const [draft, setDraft] = useState(initial);
  // Escape removes the input, which fires a blur; only the first ending counts.
  const ended = useRef(false);
  const end = (value: string | null) => {
    if (ended.current) return;
    ended.current = true;
    onDone(value);
  };
  return (
    <input
      autoFocus
      aria-label={label}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => end(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') end(draft);
        if (e.key === 'Escape') end(null);
      }}
      className="w-full rounded border border-gray-300 px-1 py-0.5 text-sm"
    />
  );
}

interface AccessionPreviewRowProps {
  sheetRow: SheetRow;
  columnCount: number;
  plantIdIndex: number;
  accessionIndex: number;
  barcodeReason?: string;
  accessionReason?: string;
  /** The column being edited in this row, or null. */
  editingCol: number | null;
  highlighted: boolean;
  disabled: boolean;
  onStartEdit: (row: number, col: number) => void;
  /** A finished edit; null when cancelled. */
  onCommit: (row: number, col: number, value: string | null) => void;
  onDelete: (row: number) => void;
}

export const AccessionPreviewRow = memo(function AccessionPreviewRow({
  sheetRow,
  columnCount,
  plantIdIndex,
  accessionIndex,
  barcodeReason,
  accessionReason,
  editingCol,
  highlighted,
  disabled,
  onStartEdit,
  onCommit,
  onDelete,
}: AccessionPreviewRowProps) {
  const { row, cells } = sheetRow;
  const which = (col: number) =>
    col === plantIdIndex
      ? 'barcode'
      : col === accessionIndex
        ? 'accession'
        : null;

  return (
    <tr
      data-testid={`preview-row-${row}`}
      data-highlighted={highlighted ? 'true' : undefined}
      className={highlighted ? 'bg-yellow-100' : 'even:bg-gray-50'}
    >
      <td className="border-b border-gray-100 px-2 py-2 text-xs text-gray-500">
        {row}
      </td>
      {[...Array(columnCount).keys()].map((col) => {
        const kind = which(col);
        const editable = !disabled && kind !== null;
        const reason =
          kind === 'barcode'
            ? barcodeReason
            : kind === 'accession'
              ? accessionReason
              : undefined;
        const isEditing = editingCol === col;
        return (
          <td
            key={col}
            title={reason}
            data-testid={kind ? `cell-${row}-${kind}` : undefined}
            onClick={() => editable && !isEditing && onStartEdit(row, col)}
            className={`border-b border-gray-100 px-3 py-2 ${columnClass(col, plantIdIndex, accessionIndex)} ${
              reason
                ? 'outline outline-2 -outline-offset-2 outline-red-500'
                : ''
            } ${editable ? 'cursor-text' : ''}`}
          >
            {isEditing ? (
              <CellEditor
                initial={cells[col] ?? ''}
                label={`Row ${row} ${kind === 'barcode' ? 'plant barcode' : 'accession'}`}
                onDone={(value) => onCommit(row, col, value)}
              />
            ) : (
              cells[col] || ''
            )}
          </td>
        );
      })}
      <td className="border-b border-gray-100 px-2 py-2 text-right">
        <button
          type="button"
          aria-label={`Delete row ${row}`}
          title="Leave this row out of the upload"
          disabled={disabled}
          onClick={() => onDelete(row)}
          className="rounded px-1 text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
        >
          ×
        </button>
      </td>
    </tr>
  );
});
