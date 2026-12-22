/**
 * The accession upload preview in pages of 100 rows: Previous / Next and page numbers,
 * pages with problems marked, problem rows as links, a long problem list cut at 10,
 * and rows deleted from what is uploaded. Every row is checked, whatever the page.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import {
  openUpload,
  plantRows,
  problemList,
  uploadButton,
} from './accession-upload-helpers';

let createWithMappings: ReturnType<typeof vi.fn>;

beforeEach(() => {
  createWithMappings = vi.fn().mockResolvedValue({
    success: true,
    data: { id: 'new', name: 'x', mappingCount: 1 },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (global.window as any).electron.database.accessions = { createWithMappings };
});

/** `plantRows(count)` with some rows replaced, keyed by spreadsheet row. */
function rowsWith(count: number, changes: Record<number, string[]>) {
  const rows = plantRows(count);
  for (const [row, cells] of Object.entries(changes)) {
    rows[Number(row) - 1] = cells;
  }
  return rows;
}

const shown = () => screen.getByTestId('preview-range');
const row = (n: number) => screen.queryByTestId(`preview-row-${n}`);
const pager = () => screen.getByTestId('preview-pager');
const pageButton = (name: string | RegExp) =>
  within(pager()).queryByRole('button', { name });

describe('Accession upload preview pages', () => {
  it('shows 100 rows at a time, with Previous and Next', async () => {
    const { user } = await openUpload('P.xlsx', plantRows(250));
    expect(shown()).toHaveTextContent('Rows 1–100 of 250');
    expect(row(2)).toBeInTheDocument();
    expect(row(101)).toBeInTheDocument();
    expect(row(102)).not.toBeInTheDocument();
    expect(pageButton('Previous')).toBeDisabled();

    await user.click(pageButton('Next')!);
    expect(shown()).toHaveTextContent('Rows 101–200 of 250');
    expect(row(101)).not.toBeInTheDocument();
    expect(row(102)).toBeInTheDocument();

    await user.click(pageButton('Next')!);
    expect(shown()).toHaveTextContent('Rows 201–250 of 250');
    expect(pageButton('Next')).toBeDisabled();
  });

  it('puts the pager above the table, in a box sized to the window', async () => {
    await openUpload('P.xlsx', plantRows(250));
    const table = screen.getByTestId('preview-table');
    expect(
      pager().compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    // Both scrollbars stay in view on a wide sheet, and the headings stay on top.
    expect(table).toHaveClass('max-h-[70vh]', 'overflow-auto');
    expect(table.querySelector('thead')).toHaveClass('sticky', 'top-0');
  });

  it('opens every page at its first row, wherever the last one was scrolled to', async () => {
    const { user } = await openUpload('P.xlsx', plantRows(250));
    const table = screen.getByTestId('preview-table');
    table.scrollTop = 500;
    await user.click(pageButton('Next')!);
    expect(table.scrollTop).toBe(0);
    table.scrollTop = 500;
    await user.click(pageButton('Previous')!);
    expect(table.scrollTop).toBe(0);
  });

  it('has no page buttons for 100 rows or fewer', async () => {
    await openUpload('P.xlsx', plantRows(100));
    expect(shown()).toHaveTextContent('Rows 1–100 of 100');
    expect(pageButton('Next')).not.toBeInTheDocument();
    expect(row(101)).toBeInTheDocument();
  });

  it('keeps the page after an edit, and goes back to page 1 when a column changes', async () => {
    const { user } = await openUpload('P.xlsx', plantRows(250));
    await user.click(pageButton('Next')!);
    await user.click(screen.getByTestId('cell-150-barcode'));
    await user.type(
      within(screen.getByTestId('cell-150-barcode')).getByRole('textbox'),
      'X{Enter}'
    );
    expect(screen.getByTestId('cell-150-barcode')).toHaveTextContent('P-150X');
    expect(shown()).toHaveTextContent('Rows 101–200 of 250');

    await user.selectOptions(screen.getByTestId('accession-selector'), 'Extra');
    expect(shown()).toHaveTextContent('Rows 1–100 of 250');
  });

  it('checks every row, not just the page shown', async () => {
    await openUpload('P.xlsx', rowsWith(250, { 230: ['P 230', 'Col-0'] }));
    expect(shown()).toHaveTextContent('Rows 1–100 of 250');
    expect(problemList()).toHaveTextContent('Row 230: barcode can only use');
    expect(uploadButton()).toBeDisabled();
  });

  it('shows the first, last and nearby pages, and every page with a problem, marked', async () => {
    const { user } = await openUpload(
      'P.xlsx',
      rowsWith(1000, {
        230: ['P 230', 'Col-0'],
        245: ['P 245', 'Col-0'],
        804: ['P 804', 'Col-0'],
      })
    );
    const labels = within(pager())
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(labels).toEqual([
      'Previous',
      'Page 1',
      'Page 2',
      'Page 3, 2 rows with problems',
      'Page 9, 1 row with problems',
      'Page 10',
      'Next',
    ]);
    expect(pageButton('Page 3, 2 rows with problems')).toHaveTextContent('3');
    expect(pageButton('Page 3, 2 rows with problems')).toHaveTextContent('2');
    expect(within(pager()).getAllByText('…')).toHaveLength(1);

    await user.click(pageButton('Page 9, 1 row with problems')!);
    expect(shown()).toHaveTextContent('Rows 801–900 of 1,000');

    await user.click(screen.getByTestId('cell-804-barcode'));
    const input = within(screen.getByTestId('cell-804-barcode')).getByRole(
      'textbox'
    );
    await user.clear(input);
    await user.type(input, 'P-804{Enter}');
    expect(pageButton('Page 9')).toBeInTheDocument();
  });

  it('shows every page number up to 7 pages', async () => {
    await openUpload('P.xlsx', plantRows(700));
    expect(pageButton('Page 7')).toBeInTheDocument();
    expect(within(pager()).queryByText('…')).not.toBeInTheDocument();
  });

  it('opens a problem row from its link and highlights it', async () => {
    const { user } = await openUpload(
      'P.xlsx',
      rowsWith(250, { 230: ['P-4', 'Col-0'] })
    );
    const list = problemList()!;
    expect(list).toHaveTextContent('Rows 4 and 230: duplicate barcode "P-4".');
    await user.click(within(list).getByRole('button', { name: 'Row 230' }));
    expect(shown()).toHaveTextContent('Rows 201–250 of 250');
    expect(row(230)).toHaveAttribute('data-highlighted', 'true');
    expect(row(231)).not.toHaveAttribute('data-highlighted');
  });

  it('scrolls to the row again when its link is clicked a second time', async () => {
    const scrolled = vi
      .spyOn(Element.prototype, 'scrollIntoView')
      .mockImplementation(() => undefined);
    try {
      const { user } = await openUpload(
        'P.xlsx',
        rowsWith(250, { 230: ['P-4', 'Col-0'] })
      );
      const link = within(problemList()!).getByRole('button', {
        name: 'Row 230',
      });
      await user.click(link);
      await user.click(link);
      expect(scrolled).toHaveBeenCalledTimes(2);
    } finally {
      scrolled.mockRestore();
    }
  });

  it('takes the highlight off once the row has no problem, even when another row was fixed', async () => {
    const { user } = await openUpload(
      'P.xlsx',
      rowsWith(250, { 230: ['P-4', 'Col-0'] })
    );
    await user.click(
      within(problemList()!).getByRole('button', { name: 'Row 4' })
    );
    expect(row(4)).toHaveAttribute('data-highlighted', 'true');
    // Fix the other copy, row 230: row 4 is no longer a duplicate.
    await user.click(pageButton(/^Page 3/)!);
    await user.click(screen.getByTestId('cell-230-barcode'));
    const input = within(screen.getByTestId('cell-230-barcode')).getByRole(
      'textbox'
    );
    await user.clear(input);
    await user.type(input, 'P-230{Enter}');
    await user.click(pageButton(/^Page 1/)!);
    expect(row(4)).not.toHaveAttribute('data-highlighted');

    // Breaking row 230 again doesn't bring the highlight back: only a click does.
    await user.click(pageButton(/^Page 3/)!);
    await user.click(screen.getByTestId('cell-230-barcode'));
    const again = within(screen.getByTestId('cell-230-barcode')).getByRole(
      'textbox'
    );
    await user.clear(again);
    await user.type(again, 'P-4{Enter}');
    await user.click(pageButton(/^Page 1/)!);
    expect(problemList()).toHaveTextContent('Rows 4 and 230');
    expect(row(4)).not.toHaveAttribute('data-highlighted');
  });

  it('gives both reasons when a cell has two problems', async () => {
    await openUpload('P.xlsx', [
      ['Barcode', 'Line'],
      ['P 2', 'Col-0'],
      ['P 2', 'Ler'],
    ]);
    expect(screen.getByTestId('cell-2-barcode')).toHaveAttribute(
      'title',
      'Only letters, digits, - and _; Duplicate barcode'
    );
  });

  it('lists the first 10 problems, then how many more', async () => {
    const rows: string[][] = [['Barcode', 'Line']];
    for (let i = 0; i < 14; i++) rows.push([`D-${i}`, 'a'], [`D-${i}`, 'b']);
    await openUpload('P.xlsx', rows);
    expect(within(problemList()!).getAllByRole('listitem')).toHaveLength(10);
    expect(problemList()).toHaveTextContent('…and 4 more problems.');
    expect(uploadButton()).toBeDisabled();
  });
});

describe('Deleting rows in the accession upload preview', () => {
  const withBlanks = [
    ['Barcode', 'Line'],
    ['P-2', 'Col-0'],
    ['', ''],
    ['P-4', 'Ler'],
    ['', ''],
    ['P-6', 'Col-0'],
  ];

  it('deletes the rows with empty cells, keeps the other row numbers, and uploads the rest', async () => {
    const { user } = await openUpload('P.xlsx', withBlanks);
    expect(problemList()).toHaveTextContent('Rows 3 and 5: blank rows.');
    expect(uploadButton()).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Delete blank rows' }));
    expect(row(3)).not.toBeInTheDocument();
    expect(row(5)).not.toBeInTheDocument();
    expect(row(4)?.querySelector('td')).toHaveTextContent(/^4$/);
    expect(problemList()).not.toBeInTheDocument();
    expect(shown()).toHaveTextContent('Rows 1–3 of 3');

    await user.click(uploadButton());
    await waitFor(() =>
      expect(createWithMappings).toHaveBeenCalledWith({ name: 'P.xlsx' }, [
        { row: 2, plant_barcode: 'P-2', accession_name: 'Col-0' },
        { row: 4, plant_barcode: 'P-4', accession_name: 'Ler' },
        { row: 6, plant_barcode: 'P-6', accession_name: 'Col-0' },
      ])
    );
  });

  it('"Delete blank rows" deletes every listed row, also past the first 10', async () => {
    const rows: string[][] = [
      ['Barcode', 'Line'],
      ['P-2', 'Col-0'],
    ];
    for (let i = 0; i < 13; i++) rows.push(['', '']);
    const { user } = await openUpload('P.xlsx', rows);
    expect(problemList()).toHaveTextContent('and 3 more: blank rows.');
    await user.click(screen.getByRole('button', { name: 'Delete blank rows' }));
    expect(problemList()).not.toBeInTheDocument();
    expect(shown()).toHaveTextContent('Rows 1–1 of 1');
  });

  it('keeps half-filled rows out of "Delete blank rows": they are plants to fix', async () => {
    const { user } = await openUpload('P.xlsx', [
      ['Barcode', 'Line'],
      ['P-2', 'Col-0'],
      ['', ''],
      ['P-4', ''],
      ['', 'Ler'],
    ]);
    const list = problemList()!;
    expect(list).toHaveTextContent('Row 3: blank row.');
    expect(list).toHaveTextContent('Row 4: missing accession.');
    expect(list).toHaveTextContent('Row 5: missing barcode.');
    expect(screen.getByTestId('cell-4-accession')).toHaveAttribute(
      'title',
      'Missing'
    );
    expect(screen.getByTestId('cell-4-barcode')).not.toHaveAttribute('title');
    expect(
      within(list).getAllByRole('button', { name: /^Delete/ })
    ).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Delete blank row' }));
    expect(row(3)).not.toBeInTheDocument();
    expect(row(4)).toBeInTheDocument();
    expect(row(5)).toBeInTheDocument();
    expect(uploadButton()).toBeDisabled();
  });

  it('deletes one row with its × button', async () => {
    const { user } = await openUpload('P.xlsx', withBlanks);
    await user.click(screen.getByRole('button', { name: 'Delete row 3' }));
    expect(row(3)).not.toBeInTheDocument();
    expect(problemList()).toHaveTextContent('Row 5: blank row.');
    expect(
      screen.getByRole('button', { name: 'Delete blank row' })
    ).toBeInTheDocument();
  });

  it('refuses the upload when every row is deleted', async () => {
    const { user } = await openUpload('P.xlsx', [
      ['Barcode', 'Line'],
      ['P-2', 'Col-0'],
    ]);
    await user.click(screen.getByRole('button', { name: 'Delete row 2' }));
    expect(problemList()).toHaveTextContent('No rows to upload.');
    expect(uploadButton()).toBeDisabled();
    expect(screen.queryByTestId('preview-range')).not.toBeInTheDocument();
  });

  it('shows the page before when a delete empties the last page', async () => {
    const { user } = await openUpload('P.xlsx', plantRows(101));
    await user.click(pageButton('Next')!);
    expect(shown()).toHaveTextContent('Rows 101–101 of 101');
    await user.click(screen.getByRole('button', { name: 'Delete row 102' }));
    expect(shown()).toHaveTextContent('Rows 1–100 of 100');
    expect(row(101)).toBeInTheDocument();
  });
});
