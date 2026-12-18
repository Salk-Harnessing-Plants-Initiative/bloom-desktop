/**
 * Tests for the Scan Files panel's listing.
 *
 * The panel shows the current scan session's images, 10 per page, newest
 * first. The main process lists only the session folder it is given, returns
 * one page plus the session's image count, and never falls back to the whole
 * scan output folder.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  listScanFilesPage,
  listScanFilesResponse,
} from '../../src/main/scan-file-listing';
import { SCAN_FILES_PAGE_SIZE } from '../../src/types/graviscan';

const BASE = new Date('2026-12-01T00:00:00Z').getTime();
const MIN = 60 * 1000;

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-file-listing-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

function setTime(p: string, ms: number) {
  const t = new Date(ms);
  fs.utimesSync(p, t, t);
}

/** Create a folder with `count` images, one minute apart, the newest at `newestMs`. */
function makeSession(name: string, count: number, newestMs: number): string {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < count; i++) {
    const file = path.join(
      dir,
      `${path.basename(name)}_img${String(i).padStart(4, '0')}.tif`
    );
    fs.writeFileSync(file, 'x');
    setTime(file, newestMs - (count - 1 - i) * MIN);
  }
  return dir;
}

const img = (i: number) => `session_img${String(i).padStart(4, '0')}.tif`;
const names = (files: { name: string }[]) => files.map((f) => f.name);

/** Images listed on a page, newest first, for a session of `count` images. */
function pageNames(count: number, page: number): string[] {
  const newest = count - 1 - page * SCAN_FILES_PAGE_SIZE;
  const n = Math.min(SCAN_FILES_PAGE_SIZE, newest + 1);
  return Array.from({ length: n }, (_, i) => img(newest - i));
}

async function listFiles(dir: string, page?: number) {
  return (await listScanFilesPage(dir, page)).files;
}

describe('listScanFilesPage', () => {
  it('pages are 10 images', () => {
    expect(SCAN_FILES_PAGE_SIZE).toBe(10);
  });

  it("returns the first page: the session's 10 newest images, newest first, and the count", async () => {
    const session = makeSession('session', 25, BASE + 100 * MIN);

    const result = await listScanFilesPage(session);

    expect(names(result.files)).toEqual(pageNames(25, 0));
    expect(result.total).toBe(25);
    expect(result.page).toBe(0);
  });

  it('returns later pages, the last one partly filled', async () => {
    const session = makeSession('session', 25, BASE + 100 * MIN);

    const second = await listScanFilesPage(session, 1);
    const third = await listScanFilesPage(session, 2);

    expect(names(second.files)).toEqual(pageNames(25, 1));
    expect(second.page).toBe(1);
    expect(names(third.files)).toEqual([
      img(4),
      img(3),
      img(2),
      img(1),
      img(0),
    ]);
    expect(third.page).toBe(2);
    expect(third.total).toBe(25);
  });

  it('returns the last page for a page past the end', async () => {
    const session = makeSession('session', 25, BASE + 100 * MIN);

    const result = await listScanFilesPage(session, 7);

    expect(result.page).toBe(2);
    expect(names(result.files)).toEqual(pageNames(25, 2));
  });

  it.each([-1, 1.5, Number.NaN])(
    'returns the first page for page %s',
    async (page) => {
      const session = makeSession('session', 25, BASE + 100 * MIN);

      const result = await listScanFilesPage(session, page);

      expect(result.page).toBe(0);
      expect(names(result.files)).toEqual(pageNames(25, 0));
    }
  );

  it('lists every image across the pages, each once', async () => {
    const session = makeSession('session', 23, BASE + 100 * MIN);

    const all: string[] = [];
    for (let p = 0; p < 3; p++) all.push(...(await listFiles(session, p)));

    expect(all).toHaveLength(23);
    expect(new Set(all).size).toBe(23);
  });

  it('orders images saved in the same second by name, and lists upper-case extensions', async () => {
    const dir = path.join(root, 'session');
    fs.mkdirSync(dir);
    for (const name of ['a.tif', 'c.tif', 'B.TIF']) {
      fs.writeFileSync(path.join(dir, name), 'x');
      setTime(path.join(dir, name), BASE);
    }

    expect(names(await listFiles(dir))).toEqual(['c.tif', 'B.TIF', 'a.tif']);
  });

  it('returns all images, newest first, when there are fewer than 10', async () => {
    const session = makeSession('session', 3, BASE);

    const files = await listFiles(session);

    expect(files.map((f) => f.name)).toEqual([
      'session_img0002.tif',
      'session_img0001.tif',
      'session_img0000.tif',
    ]);
  });

  it('lists only the given folder, not its subfolders or sibling folders', async () => {
    const session = makeSession('session', 2, BASE);
    makeSession('session/nested', 5, BASE + 50 * MIN);
    makeSession('other-session', 5, BASE + 90 * MIN);

    const files = await listFiles(session);

    expect(files.map((f) => f.name)).toEqual([
      'session_img0001.tif',
      'session_img0000.tif',
    ]);
  });

  it('ignores files that are not images', async () => {
    const session = makeSession('session', 2, BASE);
    fs.writeFileSync(path.join(session, 'metadata.csv'), 'x');
    fs.writeFileSync(path.join(session, 'notes.txt'), 'x');
    setTime(path.join(session, 'metadata.csv'), BASE + 20 * MIN);

    const files = await listFiles(session);

    expect(files.map((f) => f.name)).toEqual([
      'session_img0001.tif',
      'session_img0000.tif',
    ]);
  });

  it('returns each file with name, path, size, time and folder', async () => {
    const session = makeSession('exp_wave0_20261201T000000', 1, BASE);

    const files = await listFiles(session);

    expect(files).toEqual([
      {
        name: 'exp_wave0_20261201T000000_img0000.tif',
        path: path.join(session, 'exp_wave0_20261201T000000_img0000.tif'),
        size: 1,
        modifiedAt: new Date(BASE).toISOString(),
        folder: 'exp_wave0_20261201T000000',
      },
    ]);
  });

  it('returns no files when the folder does not exist yet', async () => {
    await expect(
      listScanFilesPage(path.join(root, 'not-created-yet'))
    ).resolves.toEqual({ files: [], total: 0, page: 0 });
  });

  it('skips an image it cannot read', async () => {
    const session = makeSession('session', 3, BASE);
    const realStat = fs.promises.stat;
    vi.spyOn(fs.promises, 'stat').mockImplementation(((
      p: fs.PathLike,
      ...rest: unknown[]
    ) => {
      if (path.basename(String(p)) === 'session_img0001.tif') {
        return Promise.reject(
          Object.assign(new Error('EACCES'), { code: 'EACCES' })
        );
      }
      return (realStat as (...a: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.promises.stat);

    const files = await listFiles(session);

    expect(files.map((f) => f.name)).toEqual([
      'session_img0002.tif',
      'session_img0000.tif',
    ]);
  });
});

describe('listScanFilesResponse (graviscan:list-scan-files)', () => {
  it('returns no files, without reading anything, when no folder is given', async () => {
    const readdir = vi.spyOn(fs.promises, 'readdir');

    for (const dirPath of [undefined, null, '']) {
      await expect(
        listScanFilesResponse(dirPath as string | undefined)
      ).resolves.toEqual({ success: true, files: [], total: 0, page: 0 });
    }
    expect(readdir).not.toHaveBeenCalled();
  });

  it("returns the asked-for page of the session's images", async () => {
    const session = makeSession('session', 12, BASE);

    const first = await listScanFilesResponse(session);
    const second = await listScanFilesResponse(session, 1);

    expect(first.success).toBe(true);
    expect(first.total).toBe(12);
    expect(first.files).toHaveLength(10);
    expect(first.files[0].name).toBe('session_img0011.tif');
    expect(second.page).toBe(1);
    expect(names(second.files)).toEqual([img(1), img(0)]);
  });

  it('reports an error reading the folder as a failure', async () => {
    vi.spyOn(fs.promises, 'readdir').mockRejectedValue(
      Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await listScanFilesResponse(path.join(root, 'session'));

    expect(result).toEqual({
      success: false,
      files: [],
      total: 0,
      page: 0,
      error: 'EIO: i/o error',
    });
  });
});
