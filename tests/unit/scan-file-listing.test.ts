/**
 * Tests for listRecentScanFiles: the Scan Files panel's listing.
 *
 * The station's output folder holds tens of thousands of images, so the
 * listing must return only the newest few and read only the folders it needs.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  listRecentScanFiles,
  SCAN_FILES_LIMIT,
} from '../../src/main/scan-file-listing';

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

/**
 * Create a folder with `count` images, one minute apart, the newest at
 * `newestMs`. The folder's own time is set to `folderMs` (default: the
 * newest image's time), after the files are written.
 */
function makeFolder(
  name: string,
  count: number,
  newestMs: number,
  folderMs: number = newestMs,
  spacingMs: number = MIN
): string {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  for (let i = 0; i < count; i++) {
    const file = path.join(dir, `${name}_img${String(i).padStart(4, '0')}.tif`);
    fs.writeFileSync(file, 'x');
    setTime(file, newestMs - (count - 1 - i) * spacingMs);
  }
  setTime(dir, folderMs);
  return dir;
}

describe('listRecentScanFiles', () => {
  it('limit is 10', () => {
    expect(SCAN_FILES_LIMIT).toBe(10);
  });

  it('returns only the 10 newest images from a large folder tree, newest first', async () => {
    for (let f = 0; f < 30; f++) {
      makeFolder(`exp${String(f).padStart(2, '0')}`, 50, BASE + f * 1000 * MIN);
    }

    const files = await listRecentScanFiles(root);

    expect(files).toHaveLength(10);
    expect(files.every((f) => f.folder === 'exp29')).toBe(true);
    expect(files[0].name).toBe('exp29_img0049.tif');
    expect(files[9].name).toBe('exp29_img0040.tif');
    const times = files.map((f) => new Date(f.modifiedAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('takes the newest 10 across two folders', async () => {
    makeFolder('older', 20, BASE + 100 * MIN);
    makeFolder('newer', 4, BASE + 200 * MIN);

    const files = await listRecentScanFiles(root);

    expect(files.map((f) => f.name)).toEqual([
      'newer_img0003.tif',
      'newer_img0002.tif',
      'newer_img0001.tif',
      'newer_img0000.tif',
      'older_img0019.tif',
      'older_img0018.tif',
      'older_img0017.tif',
      'older_img0016.tif',
      'older_img0015.tif',
      'older_img0014.tif',
    ]);
  });

  it('returns everything, newest first, when there are fewer than 10 images', async () => {
    makeFolder('a', 2, BASE + 10 * MIN);
    makeFolder('b', 1, BASE + 20 * MIN);

    const files = await listRecentScanFiles(root);

    expect(files.map((f) => f.name)).toEqual([
      'b_img0000.tif',
      'a_img0001.tif',
      'a_img0000.tif',
    ]);
  });

  it('does not read folders well older than the oldest image it keeps', async () => {
    makeFolder('new', 12, BASE + 1000 * MIN);
    makeFolder('old1', 5, BASE + 500 * MIN);
    makeFolder('old2', 5, BASE + 100 * MIN);

    const readdir = vi.spyOn(fs.promises, 'readdir');
    await listRecentScanFiles(root);

    const read = readdir.mock.calls.map((c) => path.basename(String(c[0])));
    expect(read).toContain('new');
    expect(read).not.toContain('old1');
    expect(read).not.toContain('old2');
  });

  it("still finds an image written a little after its folder's time changed", async () => {
    // Folder B's time is set when its image is created; the image's own
    // time is set when writing finishes, 30 s later. Folder A's 10 images
    // (1 s apart) are all newer than B's folder time but older than B's
    // image, so a walk without a margin would stop before reading B.
    const SEC = 1000;
    makeFolder('A', 10, BASE + 10 * SEC, BASE + 10 * SEC, SEC);
    makeFolder('B', 1, BASE + 30 * SEC, BASE);

    const files = await listRecentScanFiles(root);

    expect(files[0].name).toBe('B_img0000.tif');
    expect(files).toHaveLength(10);
  });

  it('lists only the given session folder, returning its 10 newest', async () => {
    const session = makeFolder('session', 30, BASE + 500 * MIN);
    makeFolder('other', 5, BASE + 900 * MIN);

    const files = await listRecentScanFiles(session);

    expect(files).toHaveLength(10);
    expect(files.every((f) => f.folder === 'session')).toBe(true);
    expect(files[0].name).toBe('session_img0029.tif');
  });

  it('ignores files that are not images', async () => {
    const dir = makeFolder('exp', 2, BASE + 10 * MIN);
    fs.writeFileSync(path.join(dir, 'metadata.csv'), 'x');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
    setTime(path.join(dir, 'metadata.csv'), BASE + 20 * MIN);

    const files = await listRecentScanFiles(root);

    expect(files.map((f) => f.name)).toEqual([
      'exp_img0001.tif',
      'exp_img0000.tif',
    ]);
  });

  it('includes images directly in the folder, labelled with its name', async () => {
    const direct = path.join(root, 'loose.png');
    fs.writeFileSync(direct, 'x');
    setTime(direct, BASE + 50 * MIN);
    makeFolder('exp', 1, BASE + 10 * MIN);

    const files = await listRecentScanFiles(root);

    expect(files[0]).toMatchObject({
      name: 'loose.png',
      path: direct,
      folder: path.basename(root),
    });
    expect(files[1].folder).toBe('exp');
  });

  it('returns each file with name, path, size, time and folder', async () => {
    const dir = makeFolder('exp', 1, BASE);
    const files = await listRecentScanFiles(root);

    expect(files[0]).toEqual({
      name: 'exp_img0000.tif',
      path: path.join(dir, 'exp_img0000.tif'),
      size: 1,
      modifiedAt: new Date(BASE).toISOString(),
      folder: 'exp',
    });
  });

  it('returns no files when the folder does not exist', async () => {
    await expect(
      listRecentScanFiles(path.join(root, 'missing'))
    ).resolves.toEqual([]);
  });

  it('skips a folder it cannot read', async () => {
    makeFolder('good', 3, BASE + 10 * MIN);
    makeFolder('bad', 3, BASE + 20 * MIN);

    const real = fs.promises.readdir;
    vi.spyOn(fs.promises, 'readdir').mockImplementation(((
      p: fs.PathLike,
      ...rest: unknown[]
    ) => {
      if (path.basename(String(p)) === 'bad') {
        return Promise.reject(
          Object.assign(new Error('EACCES'), { code: 'EACCES' })
        );
      }
      return (real as (...a: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.promises.readdir);

    const files = await listRecentScanFiles(root);

    expect(files.map((f) => f.folder)).toEqual(['good', 'good', 'good']);
  });
});
