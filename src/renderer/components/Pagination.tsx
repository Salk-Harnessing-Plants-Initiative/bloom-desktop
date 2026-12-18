/**
 * Numbered page buttons with Previous and Next, and "N–M of T".
 *
 * Always shows the first and last page and up to two pages either side of the
 * current one, with "…" for the gaps: ‹ 1 … 47 48 49 50 51 … 5099 ›.
 * Pages are counted from 0 in code and shown from 1.
 */

const NEIGHBOURS = 2;

export type PageItem = number | 'gap';

/** The page buttons to show, counted from 0, with 'gap' for each "…". */
export function pageItems(current: number, pageCount: number): PageItem[] {
  if (pageCount <= 1) return [];
  const pages = new Set<number>([0, pageCount - 1]);
  for (let p = current - NEIGHBOURS; p <= current + NEIGHBOURS; p++) {
    if (p >= 0 && p < pageCount) pages.add(p);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const items: PageItem[] = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined) {
      // One missing page is shown as itself, not as "…".
      if (p - prev === 2) items.push(prev + 1);
      else if (p - prev > 2) items.push('gap');
    }
    items.push(p);
  });
  return items;
}

interface PaginationProps {
  /** Current page, counted from 0. */
  page: number;
  total: number;
  pageSize: number;
  /** Rows on the current page. */
  shown: number;
  onPageChange: (page: number) => void;
  /** What the rows are, e.g. "waves" or "images". */
  noun: string;
  disabled?: boolean;
}

const buttonClass =
  'min-w-[2rem] px-2 py-1 text-sm rounded border border-gray-300 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed';

export function Pagination({
  page,
  total,
  pageSize,
  shown,
  onPageChange,
  noun,
  disabled = false,
}: PaginationProps) {
  if (total === 0) return null;
  const pageCount = Math.ceil(total / pageSize);
  const first = page * pageSize + 1;
  const last = page * pageSize + shown;
  const items = pageItems(page, pageCount);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 mt-4">
      <span className="text-sm text-gray-500">
        {first.toLocaleString()}–{last.toLocaleString()} of{' '}
        {total.toLocaleString()} {noun}
      </span>
      {items.length > 0 && (
        <nav className="flex items-center gap-1" aria-label="Pages">
          <button
            type="button"
            className={buttonClass}
            onClick={() => onPageChange(page - 1)}
            disabled={disabled || page === 0}
          >
            Previous
          </button>
          {items.map((item, i) =>
            item === 'gap' ? (
              <span key={`gap-${i}`} className="px-1 text-gray-400">
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                aria-label={`Page ${item + 1}`}
                aria-current={item === page ? 'page' : undefined}
                className={
                  item === page
                    ? `${buttonClass} bg-blue-600 border-blue-600 text-white hover:bg-blue-600`
                    : buttonClass
                }
                onClick={() => onPageChange(item)}
                disabled={disabled}
              >
                {(item + 1).toLocaleString()}
              </button>
            )
          )}
          <button
            type="button"
            className={buttonClass}
            onClick={() => onPageChange(page + 1)}
            disabled={disabled || page >= pageCount - 1}
          >
            Next
          </button>
        </nav>
      )}
    </div>
  );
}
