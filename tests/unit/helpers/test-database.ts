/**
 * A real SQLite database for unit tests, in a new temporary folder.
 *
 * The tables are created from the current schema (prisma/schema.prisma),
 * not by replaying every migration. Older migrations rebuild tables (create a
 * copy, drop the old table, rename the copy), and replaying them step by step
 * failed at random on the Linux CI runner. Whether the migrations themselves
 * match the schema is checked separately by scripts/verify-migrations.sh and
 * the database upgrade tests.
 *
 * Safety: the database is always a new file inside a folder this helper has
 * just created under the system temp folder. It never opens the app's
 * database (~/.bloom) or BLOOM_DATABASE_URL, and close() removes only the
 * folder it created.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';

const REPO_ROOT = path.join(__dirname, '../../..');
const SCHEMA_PATH = path.join(REPO_ROOT, 'prisma/schema.prisma');
const PRISMA_CLI = path.join(REPO_ROOT, 'node_modules/prisma/build/index.js');
const TEMP_PREFIX = 'bloom-test-db-';

/**
 * Splits SQL into statements the way the app's migration runner does
 * (src/main/database.ts runMigrations): on ';' first, then drops '--' lines.
 */
export function appStyleStatements(sql: string): string[] {
  return sql
    .split(';')
    .map((s) =>
      s
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('--'))
        .join('\n')
        .trim()
    )
    .filter((s) => s.length > 0);
}

let schemaStatements: string[] | null = null;

/** The CREATE statements for the current schema, generated once per run. */
function getSchemaStatements(): string[] {
  if (!schemaStatements) {
    const sql = execFileSync(
      process.execPath,
      [
        PRISMA_CLI,
        'migrate',
        'diff',
        '--from-empty',
        '--to-schema-datamodel',
        SCHEMA_PATH,
        '--script',
      ],
      { cwd: REPO_ROOT, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    schemaStatements = appStyleStatements(sql);
    if (schemaStatements.length === 0) {
      throw new Error('prisma migrate diff produced no SQL');
    }
  }
  return schemaStatements;
}

function isOwnTempDir(dir: string): boolean {
  const resolved = path.resolve(dir);
  return (
    path.dirname(resolved) === path.resolve(os.tmpdir()) &&
    path.basename(resolved).startsWith(TEMP_PREFIX)
  );
}

export interface TestDatabase {
  db: PrismaClient;
  close: () => Promise<void>;
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const statements = getSchemaStatements();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
  const file = path.join(dir, 'test.db');
  if (!isOwnTempDir(dir) || fs.existsSync(file)) {
    throw new Error(`Refusing to use test database at ${file}`);
  }

  // One connection, so each statement runs where the previous one did.
  const db = new PrismaClient({
    datasources: { db: { url: `file:${file}?connection_limit=1` } },
  });
  for (const stmt of statements) {
    await db.$executeRawUnsafe(stmt);
  }

  return {
    db,
    close: async () => {
      await db.$disconnect();
      if (isOwnTempDir(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
