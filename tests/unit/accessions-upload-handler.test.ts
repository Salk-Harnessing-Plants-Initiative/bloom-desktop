/**
 * db:accessions:createWithMappings through its IPC handler, on a copy of the migrated
 * template database: an upload that breaks the upload rules saves nothing; a clean
 * one is saved trimmed.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from 'vitest';
import fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEMPLATE_DB_ABSOLUTE_PATH } from './global-setup';

const { handlers, holder } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  holder: { db: null as unknown },
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
      handlers.set(channel, fn),
  },
  BrowserWindow: class {},
}));
vi.mock('../../src/main/database', () => ({
  getDatabase: () => holder.db,
}));

import { registerDatabaseHandlers } from '../../src/main/database-handlers';

const privateDbPath =
  fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-accession-upload-db-')) +
  path.sep +
  'dev.db';
fs.copyFileSync(TEMPLATE_DB_ABSOLUTE_PATH, privateDbPath);
const prisma = new PrismaClient({
  datasources: { db: { url: `file:${privateDbPath}` } },
});
holder.db = prisma;

type Result = { success: boolean; error?: string };
const upload = (name: string, mappings: object[]) =>
  handlers.get('db:accessions:createWithMappings')!(
    {},
    { name },
    mappings
  ) as Promise<Result>;

async function clean() {
  await prisma.plantAccessionMappings.deleteMany();
  await prisma.accessions.deleteMany();
}

beforeAll(async () => {
  await prisma.$connect();
  registerDatabaseHandlers({ markMetadataDeleted: () => undefined });
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
  fs.rmSync(path.dirname(privateDbPath), { recursive: true, force: true });
});
beforeEach(clean);

describe('db:accessions:createWithMappings', () => {
  it('saves nothing when a barcode a scan could never match is sent', async () => {
    const result = await upload('STL_soy.xlsx', [
      { plant_barcode: 'STL-001', accession_name: 'Col-0', row: 2 },
      { plant_barcode: 'STL 002', accession_name: 'Col-0', row: 3 },
    ]);
    expect(result.success).toBe(false);
    expect(result.error).toContain('Row 3: barcode can only use');
    expect(await prisma.accessions.count()).toBe(0);
    expect(await prisma.plantAccessionMappings.count()).toBe(0);
  });

  it('refuses a fully empty row, naming it, and saves nothing', async () => {
    const result = await upload('STL_soy.xlsx', [
      { plant_barcode: 'STL-001', accession_name: 'Col-0', row: 2 },
      { plant_barcode: '', accession_name: '', row: 3 },
      { plant_barcode: 'STL-002', accession_name: 'Ler', row: 4 },
    ]);
    expect(result.success).toBe(false);
    expect(result.error).toContain('Row 3: empty barcode or accession.');
    expect(await prisma.accessions.count()).toBe(0);
    expect(await prisma.plantAccessionMappings.count()).toBe(0);
  });

  it('refuses a second file with the same name in another case', async () => {
    expect(
      (
        await upload('STL_soy.xlsx', [
          { plant_barcode: 'A', accession_name: 'x' },
        ])
      ).success
    ).toBe(true);
    const again = await upload('stl_SOY.xlsx', [
      { plant_barcode: 'B', accession_name: 'y' },
    ]);
    expect(again.error).toContain('"STL_soy.xlsx" already exists');
    expect(await prisma.accessions.count()).toBe(1);
  });

  it('saves a clean upload, trimmed', async () => {
    const result = await upload(' STL_soy.xlsx ', [
      { plant_barcode: ' STL-001 ', accession_name: ' Col-0 ' },
    ]);
    expect(result.success).toBe(true);
    const file = await prisma.accessions.findFirst({
      include: { mappings: true },
    });
    expect(file?.name).toBe('STL_soy.xlsx');
    expect(
      file?.mappings.map((m) => [m.plant_barcode, m.accession_name])
    ).toEqual([['STL-001', 'Col-0']]);
  });
});
