/**
 * Which page numbers the accession upload preview's pager shows: all of them up to 7
 * pages; past that the first, last, current and nearby pages, and every page with a
 * problem, with null for each gap ("…").
 */
import { describe, it, expect } from 'vitest';
import { visiblePages } from '../../../src/renderer/components/AccessionPreviewPager';

const none = new Map<number, number>();

describe('visiblePages', () => {
  it('shows every page up to 7 pages', () => {
    expect(visiblePages(1, 0, none)).toEqual([0]);
    expect(visiblePages(7, 3, none)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('shows the first, last, current and nearby pages past 7, with gaps', () => {
    expect(visiblePages(20, 0, none)).toEqual([0, 1, null, 19]);
    expect(visiblePages(20, 10, none)).toEqual([0, null, 9, 10, 11, null, 19]);
    expect(visiblePages(20, 19, none)).toEqual([0, null, 18, 19]);
  });

  it('always shows pages with a problem', () => {
    expect(visiblePages(20, 0, new Map([[8, 2]]))).toEqual([
      0,
      1,
      null,
      8,
      null,
      19,
    ]);
  });

  it('leaves no gap between pages that are next to each other', () => {
    expect(visiblePages(20, 0, new Map([[2, 1]]))).toEqual([0, 1, 2, null, 19]);
  });
});
