// @vitest-environment node
/**
 * Where a GraviScan download may be saved: only on an external drive, never
 * on the station's own disks.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  NOT_EXTERNAL_MESSAGE,
  defaultDownloadFolder,
  destinationProblem,
  externalMountRoots,
  externalDriveState,
  isInside,
  safeFolderName,
} from '../../src/main/graviscan-download-destination';
import { diskSpaceOf } from '../../src/main/graviscan-download';

const TEMP_PREFIX = 'bloom-test-dest-';

let root: string;
let mountRoot: string;
let drive: string;
let systemDir: string;

/** Remove only a folder this file created. */
function removeOwnTempDir(dir: string) {
  const resolved = path.resolve(dir);
  if (
    path.dirname(resolved) === fs.realpathSync(os.tmpdir()) &&
    path.basename(resolved).startsWith(TEMP_PREFIX)
  ) {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX)));
  mountRoot = path.join(root, 'media');
  drive = path.join(mountRoot, 'op', 'LAB_USB');
  systemDir = path.join(root, 'home', '.bloom');
  fs.mkdirSync(drive, { recursive: true });
  fs.mkdirSync(systemDir, { recursive: true });
});

const asRoot = process.getuid?.() === 0;
const noChmod = process.platform === 'win32' || asRoot;

/** Make `dir` read-only for the test, as a locked or read-only drive is. */
function lock(dir: string) {
  fs.chmodSync(dir, 0o555);
  locked.push(dir);
}
const locked: string[] = [];
afterEach(() => {
  // Give write back first, so the temp folder can be removed.
  for (const dir of locked.splice(0)) fs.chmodSync(dir, 0o755);
  removeOwnTempDir(root);
});

/** Everything on the drive is disk 1; everything else is the system disk. */
const deviceOf = async (p: string) =>
  p === drive || p.startsWith(drive + path.sep) ? 1 : 2;

const check = () => ({
  mountRoots: [mountRoot],
  protectedDirs: [systemDir],
  deviceOf,
});

describe('destinationProblem', () => {
  it('accepts a folder on a mounted external drive', async () => {
    const folder = path.join(drive, 'project-x');
    fs.mkdirSync(folder);

    expect(await destinationProblem(folder, check())).toBeNull();
  });

  it('refuses a folder outside the drive mount folders, even on its own disk', async () => {
    // e.g. a second internal disk mounted at /mnt.
    const otherDisk = path.join(root, 'mnt', 'disk2');
    fs.mkdirSync(otherDisk, { recursive: true });
    const ownDisk = async (p: string) =>
      p.startsWith(otherDisk) ? 3 : deviceOf(p);

    expect(
      await destinationProblem(otherDisk, { ...check(), deviceOf: ownDisk })
    ).toBe(NOT_EXTERNAL_MESSAGE);
    expect(await destinationProblem(systemDir, check())).toBe(
      NOT_EXTERNAL_MESSAGE
    );
  });

  it('refuses the mount folder itself, which is on the system disk', async () => {
    expect(await destinationProblem(path.join(mountRoot, 'op'), check())).toBe(
      NOT_EXTERNAL_MESSAGE
    );
  });

  it('refuses a folder under the mount folders that is on a protected disk', async () => {
    // e.g. an internal disk mounted under /media: same disk as the database.
    const internal = path.join(mountRoot, 'op', 'INTERNAL');
    fs.mkdirSync(internal);

    expect(await destinationProblem(internal, check())).toBe(
      NOT_EXTERNAL_MESSAGE
    );
  });

  it('says so when the folder is gone, e.g. the drive was unplugged', async () => {
    const gone = path.join(mountRoot, 'op', 'UNPLUGGED');

    expect(await destinationProblem(gone, check())).toBe(
      `The folder ${gone} can't be opened. Is the drive still plugged in?`
    );
  });

  it('checks a protected folder that does not exist yet by its nearest parent', async () => {
    const folder = path.join(drive, 'project-x');
    fs.mkdirSync(folder);

    expect(
      await destinationProblem(folder, {
        ...check(),
        protectedDirs: [path.join(systemDir, 'not', 'made', 'yet')],
      })
    ).toBeNull();
  });

  it.skipIf(process.platform === 'win32')(
    'follows a link on the drive to where it really points',
    async () => {
      const link = path.join(drive, 'to-home');
      fs.symlinkSync(systemDir, link);

      expect(await destinationProblem(link, check())).toBe(
        NOT_EXTERNAL_MESSAGE
      );
    }
  );

  it('refuses a folder whose name only starts like a mount folder', async () => {
    // /mediafoo is not inside /media.
    const lookalike = path.join(root, 'mediafoo', 'op', 'LAB_USB');
    fs.mkdirSync(lookalike, { recursive: true });

    expect(await destinationProblem(lookalike, check())).toBe(
      NOT_EXTERNAL_MESSAGE
    );
  });

  it('reads the real disk of each folder when none is given', async () => {
    // The temp folders are all on one disk, so the "drive" shares the
    // protected folder's disk.
    const real = { mountRoots: [mountRoot], protectedDirs: [systemDir] };

    expect(await destinationProblem(drive, real)).toBe(NOT_EXTERNAL_MESSAGE);
    expect(
      await destinationProblem(drive, { ...real, protectedDirs: [] })
    ).toBeNull();
  });

  it.skipIf(noChmod)('refuses a drive that cannot be written', async () => {
    lock(drive);

    expect(await destinationProblem(drive, check())).toBe(
      `Can't save to ${drive}: the drive is read-only or can't be written. Use another drive, or check this one on another computer.`
    );
  });

  it('says so when the drive can no longer be read', async () => {
    const deadMount = async (p: string) => {
      if (p.startsWith(drive)) throw new Error('EIO: i/o error');
      return 2;
    };

    expect(
      await destinationProblem(drive, { ...check(), deviceOf: deadMount })
    ).toBe(`The folder ${drive} can't be read. Is the drive still plugged in?`);
  });
});

describe('externalDriveState', () => {
  it('finds a drive mounted at /media/<user>/<drive>', async () => {
    expect(await externalDriveState(check())).toBe('writable');
  });

  it('finds a drive mounted at /media/<drive>', async () => {
    const flat = path.join(root, 'flat-media');
    const flatDrive = path.join(flat, 'STICK');
    fs.mkdirSync(flatDrive, { recursive: true });
    const onFlatDrive = async (p: string) => (p.startsWith(flatDrive) ? 1 : 2);

    expect(
      await externalDriveState({
        ...check(),
        mountRoots: [flat],
        deviceOf: onFlatDrive,
      })
    ).toBe('writable');
  });

  it('finds none when only the empty mount folders are there', async () => {
    // /media/op exists but no drive is plugged in: everything is disk 2.
    expect(
      await externalDriveState({ ...check(), deviceOf: async () => 2 })
    ).toBe('none');
  });

  it('finds none when the mount folder does not exist', async () => {
    expect(
      await externalDriveState({
        ...check(),
        mountRoots: [path.join(root, 'no-media')],
      })
    ).toBe('none');
  });

  it.skipIf(noChmod)(
    'says the drive is read-only when the only drive cannot be written',
    async () => {
      lock(drive);

      expect(await externalDriveState(check())).toBe('read-only');
    }
  );

  it.skipIf(noChmod)(
    'finds a writable drive next to a read-only one',
    async () => {
      const second = path.join(mountRoot, 'op', 'SPARE');
      fs.mkdirSync(second);
      lock(drive);
      const onDrives = async (p: string) =>
        p.startsWith(drive) || p.startsWith(second) ? 1 : 2;

      expect(await externalDriveState({ ...check(), deviceOf: onDrives })).toBe(
        'writable'
      );
    }
  );
});

describe('safeFolderName', () => {
  it('keeps an ordinary experiment name', () => {
    expect(safeFolderName('GA-Root 2026')).toBe('GA-Root 2026');
  });

  it('replaces characters USB drives refuse', () => {
    expect(safeFolderName('Drought 12:00')).toBe('Drought 12_00');
    expect(safeFolderName('a/b\\c*d?e"f<g>h|i')).toBe('a_b_c_d_e_f_g_h_i');
    expect(safeFolderName('tab\there')).toBe('tab_here');
  });

  it('never leaves the chosen folder', () => {
    for (const name of ['..', '.', '', '../x', '..\\x', 'x/../..', '...']) {
      const folder = path.join('/media/op/LAB_USB', safeFolderName(name));
      expect(isInside('/media/op/LAB_USB', folder)).toBe(true);
    }
  });

  it('drops trailing dots and spaces, which Windows drops too', () => {
    expect(safeFolderName('Exp 1. ')).toBe('Exp 1');
  });
});

describe('isInside', () => {
  it('is true only strictly inside the folder', () => {
    expect(isInside('/media', '/media/op/LAB_USB')).toBe(true);
    expect(isInside('/media', '/media')).toBe(false);
    expect(isInside('/media', '/mediafoo/op')).toBe(false);
    expect(isInside('/media', '/media/../home')).toBe(false);
    expect(isInside('/media', '/media/..LAB')).toBe(true);
  });
});

describe('drive folders by platform', () => {
  it('uses the Linux desktop mount folders on Linux, and none on Windows', () => {
    expect(externalMountRoots('linux')).toEqual(['/media', '/run/media']);
    expect(externalMountRoots('win32')).toEqual([]);
    expect(defaultDownloadFolder('linux')).toBe(
      path.join('/media', os.userInfo().username)
    );
  });
});

describe('diskSpaceOf', () => {
  it('reads the real free and total space, from the nearest existing folder', async () => {
    for (const dir of [root, path.join(root, 'not', 'made', 'yet')]) {
      const space = await diskSpaceOf(dir);
      expect(space.freeBytes).toBeGreaterThan(0);
      expect(space.freeBytes).toBeLessThanOrEqual(space.totalBytes);
    }
  });
});
