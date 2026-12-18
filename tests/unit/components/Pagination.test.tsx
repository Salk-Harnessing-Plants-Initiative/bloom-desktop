/**
 * Tests for the numbered page buttons used by Browse Scans.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import {
  Pagination,
  pageItems,
} from '../../../src/renderer/components/Pagination';

/** Shown labels: pages from 1, "…" for gaps. */
const labels = (current: number, count: number) =>
  pageItems(current, count).map((i) => (i === 'gap' ? '…' : i + 1));

describe('pageItems', () => {
  it('shows first, last and two either side of the current page', () => {
    expect(labels(48, 5099)).toEqual([1, '…', 47, 48, 49, 50, 51, '…', 5099]);
  });

  it('has no gap at the start or end when the current page is near them', () => {
    expect(labels(0, 50)).toEqual([1, 2, 3, '…', 50]);
    expect(labels(49, 50)).toEqual([1, '…', 48, 49, 50]);
  });

  it('shows a single missing page instead of "…"', () => {
    expect(labels(3, 10)).toEqual([1, 2, 3, 4, 5, 6, '…', 10]);
  });

  it('lists every page when there are few', () => {
    expect(labels(1, 4)).toEqual([1, 2, 3, 4]);
  });

  it('shows no buttons for one page', () => {
    expect(pageItems(0, 1)).toEqual([]);
  });
});

describe('Pagination', () => {
  function renderPager(page: number, total: number, shown = 10) {
    const onPageChange = vi.fn();
    render(
      <Pagination
        page={page}
        total={total}
        pageSize={10}
        shown={shown}
        onPageChange={onPageChange}
        noun="images"
      />
    );
    return onPageChange;
  }

  it('shows which rows are shown out of how many', () => {
    renderPager(48, 50989);
    expect(screen.getByText(/481–490 of\s+50,989 images/)).toBeInTheDocument();
  });

  it('calls back with the page clicked, counted from 0', () => {
    const onPageChange = renderPager(48, 50989);

    fireEvent.click(screen.getByRole('button', { name: 'Page 5099' }));
    fireEvent.click(screen.getByText('Previous'));
    fireEvent.click(screen.getByText('Next'));

    expect(onPageChange.mock.calls).toEqual([[5098], [47], [49]]);
  });

  it('marks the current page', () => {
    renderPager(48, 50989);
    expect(screen.getByRole('button', { name: 'Page 49' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });

  it('disables Previous on the first page and Next on the last', () => {
    renderPager(0, 25);
    expect(screen.getByText('Previous')).toBeDisabled();
    expect(screen.getByText('Next')).not.toBeDisabled();
  });

  it('disables Next on the last page', () => {
    renderPager(2, 25, 5);
    expect(screen.getByText('Next')).toBeDisabled();
    expect(screen.getByText(/21–25 of\s+25 images/)).toBeInTheDocument();
  });

  it('shows only the count when everything fits on one page', () => {
    renderPager(0, 7, 7);
    expect(screen.getByText(/1–7 of\s+7 images/)).toBeInTheDocument();
    expect(screen.queryByText('Next')).not.toBeInTheDocument();
  });

  it('shows nothing when there are no rows', () => {
    const { container } = render(
      <Pagination
        page={0}
        total={0}
        pageSize={10}
        shown={0}
        onPageChange={() => {}}
        noun="images"
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
