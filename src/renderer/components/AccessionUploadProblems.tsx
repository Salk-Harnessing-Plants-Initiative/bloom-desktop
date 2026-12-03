/**
 * The upload preview's problem list: the first 10 problems, each row number a link to
 * that row, then "…and N more problems." Blank rows can all be deleted from the
 * upload with one button; a half-filled row is a plant, deleted only one at a time.
 * The main process's refusal still names every problem.
 */

import {
  rowListParts,
  type AccessionFileProblem,
} from '../../utils/accession-file-rules';

/** How many problems the list shows before "…and N more problems." */
const MAX_PROBLEMS_SHOWN = 10;

interface AccessionUploadProblemsProps {
  problems: AccessionFileProblem[];
  onJump: (row: number) => void;
  onDeleteRows: (rows: number[]) => void;
  disabled: boolean;
}

/** The row list as the message writes it, with each number a link. */
function RowLinks({
  rows,
  onJump,
}: {
  rows: number[];
  onJump: (row: number) => void;
}) {
  return (
    <>
      {rowListParts(rows, true).map((part, i) =>
        typeof part === 'string' ? (
          part
        ) : (
          <button
            key={i}
            type="button"
            aria-label={`Row ${part}`}
            onClick={() => onJump(part)}
            className="font-medium underline hover:text-red-900"
          >
            {part}
          </button>
        )
      )}
    </>
  );
}

export function AccessionUploadProblems({
  problems,
  onJump,
  onDeleteRows,
  disabled,
}: AccessionUploadProblemsProps) {
  if (problems.length === 0) return null;
  const shown = problems.slice(0, MAX_PROBLEMS_SHOWN);
  const more = problems.length - shown.length;
  return (
    <div
      className="rounded-md border border-red-200 bg-red-50 p-3"
      data-testid="upload-problems"
    >
      <p className="mb-1 text-sm font-medium text-red-700">
        Fix before uploading. Click a cell to edit it, or delete the row.
      </p>
      <ul className="list-disc space-y-0.5 pl-5 text-sm text-red-700">
        {shown.map((p) => (
          <li key={p.kind + p.message}>
            {p.after === undefined ? (
              p.message
            ) : (
              <>
                <RowLinks rows={p.rows} onJump={onJump} />
                {p.after}
              </>
            )}
            {p.kind === 'blank-rows' && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onDeleteRows(p.rows)}
                className="ml-2 rounded border border-red-300 bg-white px-2 py-0.5 text-xs text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                {p.rows.length === 1 ? 'Delete blank row' : 'Delete blank rows'}
              </button>
            )}
          </li>
        ))}
      </ul>
      {more > 0 && (
        <p className="mt-1 text-sm text-red-700">
          …and {more} more {more === 1 ? 'problem' : 'problems'}.
        </p>
      )}
    </div>
  );
}
