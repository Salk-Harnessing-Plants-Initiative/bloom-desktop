/**
 * The Accessions page's plant search hook: the last answer's matches stay while a new
 * text waits for its own, none are shown after a failed search, and clearing the
 * search forgets them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useAccessionSearch } from '../../../src/renderer/hooks/useAccessionSearch';

let search: ReturnType<typeof vi.fn>;

beforeEach(() => {
  search = vi.fn();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (global.window as any).electron.database.accessions = { search };
});

const answer = (file: string, plants: number) => ({
  success: true,
  data: [{ accession_file_id: file, matching_plants: plants }],
});

describe('useAccessionSearch', () => {
  it('keeps the last matches while the new text waits for its own', async () => {
    search.mockResolvedValueOnce(answer('stl', 1));
    const { result, rerender } = renderHook(
      ({ text }) => useAccessionSearch(text),
      { initialProps: { text: 'stl-003' } }
    );
    await waitFor(() => expect(result.current.plantMatches.get('stl')).toBe(1));

    search.mockReturnValueOnce(new Promise(() => {}));
    rerender({ text: 'stl-0039' });
    expect(result.current.searchingPlants).toBe(true);
    expect(result.current.plantMatches.get('stl')).toBe(1);
  });

  it('shows no plant matches after a failed search', async () => {
    search
      .mockResolvedValueOnce(answer('stl', 1))
      .mockResolvedValueOnce({ success: false, error: 'database is locked' });
    const { result, rerender } = renderHook(
      ({ text }) => useAccessionSearch(text),
      { initialProps: { text: 'stl-003' } }
    );
    await waitFor(() => expect(result.current.plantMatches.size).toBe(1));

    rerender({ text: 'stl-0039' });
    await waitFor(() =>
      expect(result.current.error).toBe('database is locked')
    );
    expect(result.current.plantMatches.size).toBe(0);
    expect(result.current.searchingPlants).toBe(false);
  });

  it('forgets the matches when the search is cleared', async () => {
    search.mockResolvedValueOnce(answer('stl', 1));
    const { result, rerender } = renderHook(
      ({ text }) => useAccessionSearch(text),
      { initialProps: { text: 'stl-003' } }
    );
    await waitFor(() => expect(result.current.plantMatches.size).toBe(1));

    rerender({ text: '' });
    search.mockReturnValueOnce(new Promise(() => {}));
    rerender({ text: 'k' });
    // The 'k' answer hasn't come; the old 'stl-003' matches don't flash back.
    expect(result.current.plantMatches.size).toBe(0);
  });
});
