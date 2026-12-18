/**
 * A real SQLite database for unit tests, in a temporary folder, built by
 * applying the repo's migrations the same way the app does at start-up.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';

const MIGRATIONS_DIR = path.join(__dirname, '../../../prisma/migrations');

function migrationStatements(sql: string): string[] {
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

export interface TestDatabase {
  db: PrismaClient;
  close: () => Promise<void>;
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-test-db-'));
  const db = new PrismaClient({
    datasources: { db: { url: `file:${path.join(dir, 'test.db')}` } },
  });

  const migrations = fs
    .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const name of migrations) {
    const file = path.join(MIGRATIONS_DIR, name, 'migration.sql');
    if (!fs.existsSync(file)) continue;
    for (const stmt of migrationStatements(fs.readFileSync(file, 'utf-8'))) {
      await db.$executeRawUnsafe(stmt);
    }
  }

  return {
    db,
    close: async () => {
      await db.$disconnect();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
