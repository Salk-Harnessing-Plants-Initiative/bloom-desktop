/**
 * The upload preview's pager: "Rows 101–200 of 2,296", Previous / Next and page
 * numbers. Pages with problems are marked with how many rows on them have one, and
 * are always shown; other pages away from the first, last and current fold into "…".
 */

/** Up to this many pages, every page number is shown. */
const ALL_PAGES_UP_TO = 7;

const format = (n: number) => n.toLocaleString('en-US');

/** The page indexes to show, with null for a gap. */
export function visiblePages(
  pageCount: number,
  current: number,
  marked: ReadonlyMap<number, number>
): Array<number | null> {
  const all = [...Array(pageCount).keys()];
  if (pageCount <= ALL_PAGES_UP_TO) return all;
  const keep = all.filter(
    (p) =>
      p === 0 ||
      p === pageCount - 1 ||
      Math.abs(p - current) <= 1 ||
      marked.has(p)
  );
  const out: Array<number | null> = [];
  keep.forEach((p, i) => {
    if (i > 0 && p - keep[i - 1] > 1) out.push(null);
    out.push(p);
  });
  return out;
}

interface AccessionPreviewPagerProps {
  page: number;
  pageCount: number;
  rowsPerPage: number;
  totalRows: number;
  /** Page index → rows on it with a problem. */
  problemsByPage: ReadonlyMap<number, number>;
  onPage: (page: number) => void;
}

export function AccessionPreviewPager({
  page,
  pageCount,
  rowsPerPage,
  totalRows,
  problemsByPage,
  onPage,
}: AccessionPreviewPagerProps) {
  const first = page * rowsPerPage + 1;
  const last = Math.min(totalRows, (page + 1) * rowsPerPage);
  const navClass =
    'rounded border border-gray-300 px-2 py-0.5 text-xs disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div
      data-testid="preview-pager"
      className="flex flex-wrap items-center gap-1 text-xs text-gray-600"
    >
      {totalRows > 0 && (
        <span data-testid="preview-range" className="mr-2">
          Rows {format(first)}–{format(last)} of {format(totalRows)}
        </span>
      )}
      {pageCount > 1 && (
        <>
          <button
            type="button"
            className={navClass}
            disabled={page === 0}
            onClick={() => onPage(page - 1)}
          >
            Previous
          </button>
          {visiblePages(pageCount, page, problemsByPage).map((p, i) => {
            if (p === null) {
              return (
                <span key={`gap-${i}`} className="px-1">
                  …
                </span>
              );
            }
            const problems = problemsByPage.get(p) ?? 0;
            const label =
              problems === 0
                ? `Page ${p + 1}`
                : `Page ${p + 1}, ${problems} ${problems === 1 ? 'row' : 'rows'} with problems`;
            return (
              <button
                key={p}
                type="button"
                aria-label={label}
                aria-current={p === page ? 'page' : undefined}
                onClick={() => onPage(p)}
                className={`rounded border px-2 py-0.5 text-xs ${
                  p === page
                    ? 'border-gray-500 font-semibold'
                    : 'border-gray-300'
                } ${problems > 0 ? 'bg-red-50 text-red-700' : ''}`}
              >
                {p + 1}
                {problems > 0 && <span className="ml-1">⚠{problems}</span>}
              </button>
            );
          })}
          <button
            type="button"
            className={navClass}
            disabled={page === pageCount - 1}
            onClick={() => onPage(page + 1)}
          >
            Next
          </button>
        </>
      )}
    </div>
  );
}
