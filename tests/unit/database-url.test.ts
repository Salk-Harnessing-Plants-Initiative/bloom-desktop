// @vitest-environment node
/**
 * BLOOM_DATABASE_URL must name an existing database file (#532): opening a missing
 * file would create an empty database and make the station look as if its data were
 * gone. A value that isn't a file: URL is refused instead of used as a raw path.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import {
  DatabaseConfigError,
  databaseUrlPath,
  existingDatabaseFromUrl,
} from '../../src/main/database-url';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-db-url-'));

describe('existingDatabaseFromUrl (#532)', () => {
  it('returns the path of an existing database file', () => {
    const dbPath = path.join(tmp(), 'bloom.db');
    fs.writeFileSync(dbPath, '');
    const url = pathToFileURL(dbPath).href;

    expect(path.resolve(existingDatabaseFromUrl(url, '/app'))).toBe(
      path.resolve(dbPath)
    );
  });

  it('accepts a relative file: URL, resolved from the app', () => {
    const appPath = tmp();
    fs.writeFileSync(path.join(appPath, 'dev.db'), '');

    expect(existingDatabaseFromUrl('file:./dev.db', appPath)).toBe(
      path.join(appPath, 'dev.db')
    );
  });

  it('refuses a missing file, naming the path, and creates nothing', () => {
    const dir = tmp();
    const dbPath = path.join(dir, 'bloom.db');
    const url = pathToFileURL(dbPath).href;

    expect(() => existingDatabaseFromUrl(url, '/app')).toThrow(
      DatabaseConfigError
    );
    expect(() => existingDatabaseFromUrl(url, '/app')).toThrow(
      /^Database file not found: .*bloom\.db$/
    );
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('refuses a missing relative file', () => {
    expect(() => existingDatabaseFromUrl('file:./missing.db', tmp())).toThrow(
      'Database file not found'
    );
  });
});

describe('databaseUrlPath (#532)', () => {
  it('refuses a value that is not a URL, instead of using it as a raw path', () => {
    expect(() => databaseUrlPath('not a url', '/app')).toThrow(
      DatabaseConfigError
    );
    expect(() => databaseUrlPath('not a url', '/app')).toThrow(
      "BLOOM_DATABASE_URL isn't a valid file: URL: not a url"
    );
  });

  it('refuses a URL that is not a file: URL, without repeating it', () => {
    const run = () => databaseUrlPath('postgres://user:secret@host/db', '/app');
    expect(run).toThrow(
      'BLOOM_DATABASE_URL must be a file: URL, not postgres:'
    );
    expect(run).not.toThrow(/secret/);
  });

  it('turns a Windows file: URL into a drive path', () => {
    expect(
      databaseUrlPath(
        'file:///C:/Users/station/.bloom/data/bloom.db',
        '/app',
        'win32'
      )
    ).toBe('C:/Users/station/.bloom/data/bloom.db');
  });

  it('decodes an encoded path', () => {
    expect(
      databaseUrlPath('file:///home/u/My%20Data/bloom.db', '/app', 'linux')
    ).toBe('/home/u/My Data/bloom.db');
  });
});
