/**
 * Integration test: a database converted from the pilot app ends up with every index a
 * database created from the migrations has (#531).
 *
 * The pilot databases from the stations (PC2, PC3) have no Scan or Image indexes, only
 * the two email keys. The converter rebuilds the Scan table, so its indexes come back,
 * but never the Image table, so `Image_scan_id_idx` has to come from a migration.
 */

import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Database from 'better-sqlite3';
import { upgradeDatabase, MIGRATIONS } from '../../scripts/upgrade-database';

const MIGRATIONS_DIR = path.join(__dirname, '../../prisma/migrations');
const PILOT_FIXTURE = path.join(__dirname, '../fixtures/databases/v1-init.db');
const IMAGE_INDEX_MIGRATION = '20261210120000_add_missing_image_scan_index';
/** Indexes the v1 fixture has but the stations' pilot databases don't. */
const INDEXES_NOT_IN_PILOT = [
  'Scan_experiment_id_idx',
  'Scan_phenotyper_id_idx',
  'Scan_plant_id_idx',
  'Scan_capture_date_idx',
  'Image_scan_id_idx',
];

function migrationNames(): string[] {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => /^\d{14}_/.test(name))
    .sort();
}

function migrationSql(name: string): string {
  return fs.readFileSync(
    path.join(MIGRATIONS_DIR, name, 'migration.sql'),
    'utf8'
  );
}

function indexNames(db: Database.Database): string[] {
  const rows = db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'index' AND name NOT LIKE 'sqlite_autoindex%' ORDER BY name`
    )
    .all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function freshDatabase(): Database.Database {
  const db = new Database(':memory:');
  for (const name of migrationNames()) db.exec(migrationSql(name));
  return db;
}

describe('pilot database indexes after the upgrade', () => {
  let tempDir: string | undefined;
  /** Every database a test opens, so one left open by a failed assertion is still closed. */
  let openDatabases: Database.Database[] = [];

  function tracked(db: Database.Database): Database.Database {
    openDatabases.push(db);
    return db;
  }

  afterEach(() => {
    // Close first: on Windows an open database file can't be deleted (EBUSY), which
    // would hide the assertion that actually failed.
    for (const db of openDatabases) if (db.open) db.close();
    openDatabases = [];
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  });

  /** A copy of the v1 fixture with the indexes the stations' pilot databases lack. */
  function pilotDatabase(): string {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-pilot-indexes-'));
    const dbPath = path.join(tempDir, 'bloom.db');
    fs.copyFileSync(PILOT_FIXTURE, dbPath);
    const db = tracked(new Database(dbPath));
    for (const name of INDEXES_NOT_IN_PILOT) db.exec(`DROP INDEX "${name}"`);
    expect(indexNames(db)).toEqual([
      'Phenotyper_email_key',
      'Scientist_email_key',
    ]);
    db.close();
    return dbPath;
  }

  it('has the same indexes as a fresh database once converted and migrated', async () => {
    const dbPath = pilotDatabase();
    await upgradeDatabase(dbPath);

    // As on a station: the update runs the migrations the converter didn't mark as done.
    const db = tracked(new Database(dbPath));
    for (const name of migrationNames().filter((n) => !(n in MIGRATIONS))) {
      db.exec(migrationSql(name));
    }
    const fresh = tracked(freshDatabase());

    expect(indexNames(db)).toContain('Image_scan_id_idx');
    expect(indexNames(db)).toEqual(indexNames(fresh));
  });

  it('leaves a database that already has the image index unchanged', () => {
    const db = tracked(freshDatabase());
    const before = indexNames(db);

    expect(() => db.exec(migrationSql(IMAGE_INDEX_MIGRATION))).not.toThrow();
    expect(indexNames(db)).toEqual(before);
    expect(
      indexNames(db).filter((name) => name === 'Image_scan_id_idx')
    ).toHaveLength(1);
  });
});
