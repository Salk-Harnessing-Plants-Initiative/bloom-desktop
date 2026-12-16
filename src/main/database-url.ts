/**
 * Resolving `BLOOM_DATABASE_URL` to a database file (#532). When it is set, the file
 * must already exist: opening a path that doesn't exist creates a new, empty
 * database, so the station looks as if its data were gone and new scans go into the
 * wrong file. A value that isn't a `file:` URL is refused too, instead of being used
 * as a raw path.
 */

import * as fs from 'fs';
import * as path from 'path';

/** A `BLOOM_DATABASE_URL` the app won't start with. Shown to the user, then the app quits. */
export class DatabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseConfigError';
  }
}

/** The path a `BLOOM_DATABASE_URL` names, or a DatabaseConfigError if it isn't a valid `file:` URL. */
export function databaseUrlPath(
  envUrl: string,
  appPath: string,
  platform: NodeJS.Platform = process.platform
): string {
  // Relative path format: file:./path or file:../path, resolved from the app.
  const relativeMatch = envUrl.match(/^file:(\.\.?[/\\].*)$/);
  if (relativeMatch) return path.resolve(appPath, relativeMatch[1]);

  let url: URL;
  try {
    url = new URL(envUrl);
  } catch {
    throw new DatabaseConfigError(
      `BLOOM_DATABASE_URL isn't a valid file: URL: ${envUrl}`
    );
  }
  if (url.protocol !== 'file:') {
    throw new DatabaseConfigError(
      `BLOOM_DATABASE_URL must be a file: URL, not ${url.protocol}`
    );
  }
  let dbPath = decodeURIComponent(url.pathname);
  // On Windows, file: URLs give paths like "/C:/path".
  if (platform === 'win32' && dbPath.startsWith('/') && dbPath[2] === ':') {
    dbPath = dbPath.slice(1);
  }
  return dbPath;
}

/** The database file a `BLOOM_DATABASE_URL` names, which must exist. */
export function existingDatabaseFromUrl(
  envUrl: string,
  appPath: string,
  platform: NodeJS.Platform = process.platform
): string {
  const dbPath = databaseUrlPath(envUrl, appPath, platform);
  if (!fs.existsSync(dbPath)) {
    throw new DatabaseConfigError(`Database file not found: ${dbPath}`);
  }
  return dbPath;
}
