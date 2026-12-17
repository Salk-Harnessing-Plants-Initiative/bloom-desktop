/**
 * Tests for the Scan Files panel's listing.
 *
 * The panel shows the current scan session's newest images. The main process
 * lists only the session folder it is given, returns at most 10 images, and
 * never falls back to the whole scan output folder.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  listRecentScanFiles,
  listScanFilesResponse,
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

describe('listRecentScanFiles', () => {
  it('limit is 10', () => {
    expect(SCAN_FILES_LIMIT).toBe(10);
  });

  it("returns the session's 10 newest images, newest first", async () => {
    const session = makeSession('session', 30, BASE + 100 * MIN);

    const files = await listRecentScanFiles(session);

    expect(files.map((f) => f.name)).toEqual(
      Array.from(
        { length: 10 },
        (_, i) => `session_img${String(29 - i).padStart(4, '0')}.tif`
      )
    );
  });

  it('returns all images, newest first, when there are fewer than 10', async () => {
    const session = makeSession('session', 3, BASE);

    const files = await listRecentScanFiles(session);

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

    const files = await listRecentScanFiles(session);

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

    const files = await listRecentScanFiles(session);

    expect(files.map((f) => f.name)).toEqual([
      'session_img0001.tif',
      'session_img0000.tif',
    ]);
  });

  it('returns each file with name, path, size, time and folder', async () => {
    const session = makeSession('exp_wave0_20261201T000000', 1, BASE);

    const files = await listRecentScanFiles(session);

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
      listRecentScanFiles(path.join(root, 'not-created-yet'))
    ).resolves.toEqual([]);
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

    const files = await listRecentScanFiles(session);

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
      ).resolves.toEqual({ success: true, files: [] });
    }
    expect(readdir).not.toHaveBeenCalled();
  });

  it("returns the session's newest images", async () => {
    const session = makeSession('session', 12, BASE);

    const result = await listScanFilesResponse(session);

    expect(result.success).toBe(true);
    expect(result.files).toHaveLength(10);
    expect(result.files[0].name).toBe('session_img0011.tif');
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
      error: 'EIO: i/o error',
    });
  });
});
