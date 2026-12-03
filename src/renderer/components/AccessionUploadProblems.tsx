/**
 * The upload preview's problem list: the first 10 problems, each row number a link to
 * that row, then "…and N more problems." Blank rows can all be deleted from the
 * upload with one button; a half-filled row is a plant, deleted only one at a time.
 * The main process's refusal still names every problem.
 */

import { Fragment } from 'react';
import {
  MAX_ROWS_LISTED,
  type AccessionFileProblem,
} from '../../utils/accession-file-rules';

/** How many problems the list shows before "…and N more problems." */
export const MAX_PROBLEMS_SHOWN = 10;

interface AccessionUploadProblemsProps {
  problems: AccessionFileProblem[];
  onJump: (row: number) => void;
  onDeleteRows: (rows: number[]) => void;
  disabled: boolean;
}

/** The row list as `describeRows` writes it, with each number a link. */
function RowLinks({
  rows,
  capital,
  onJump,
}: {
  rows: number[];
  capital: boolean;
  onJump: (row: number) => void;
}) {
  const word = rows.length === 1 ? 'row' : 'rows';
  const shown = rows.slice(0, MAX_ROWS_LISTED);
  const more = rows.length - shown.length;
  const link = (row: number) => (
    <button
      type="button"
      aria-label={`Row ${row}`}
      onClick={() => onJump(row)}
      className="font-medium underline hover:text-red-900"
    >
      {row}
    </button>
  );
  return (
    <>
      {capital ? word[0].toUpperCase() + word.slice(1) : word}{' '}
      {shown.map((row, i) => (
        <Fragment key={row}>
          {i > 0 && (more === 0 && i === shown.length - 1 ? ' and ' : ', ')}
          {link(row)}
        </Fragment>
      ))}
      {more > 0 && ` and ${more} more`}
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
            {p.before === undefined ? (
              p.message
            ) : (
              <>
                {p.before}
                <RowLinks
                  rows={p.rows}
                  capital={p.before === ''}
                  onJump={onJump}
                />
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
