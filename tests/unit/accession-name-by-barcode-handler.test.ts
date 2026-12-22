/**
 * db:accessions:getAccessionNameByBarcode on a copy of the migrated template database:
 * the plant's accession is found whatever case the barcode is typed in, an exact match
 * wins, and only the experiment's own accession file is searched (#526).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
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
  fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-accession-lookup-db-')) +
  path.sep +
  'dev.db';
fs.copyFileSync(TEMPLATE_DB_ABSOLUTE_PATH, privateDbPath);
const prisma = new PrismaClient({
  datasources: { db: { url: `file:${privateDbPath}` } },
});
holder.db = prisma;

type Result = { success: boolean; data?: string | null; error?: string };
const lookup = (barcode: string, experimentId: string) =>
  handlers.get('db:accessions:getAccessionNameByBarcode')!(
    {},
    barcode,
    experimentId
  ) as Promise<Result>;

let experimentId = '';
let otherExperimentId = '';

beforeAll(async () => {
  registerDatabaseHandlers({ markMetadataDeleted: () => undefined });
  const file = await prisma.accessions.create({
    data: {
      name: 'STL_soy.xlsx',
      mappings: {
        create: [
          { plant_barcode: 'STL-004', accession_name: 'Col-0' },
          { plant_barcode: 'abc-1', accession_name: 'Ler' },
          // Two plants differing only in case: the exact one must win.
          { plant_barcode: 'MIX-1', accession_name: 'Upper' },
          { plant_barcode: 'mix-1', accession_name: 'Lower' },
        ],
      },
    },
  });
  const other = await prisma.accessions.create({
    data: {
      name: 'Other.xlsx',
      mappings: {
        create: [{ plant_barcode: 'OTH-1', accession_name: 'Other' }],
      },
    },
  });
  experimentId = (
    await prisma.experiment.create({
      data: { name: 'STL Soy', species: 'Soybean', accession_id: file.id },
    })
  ).id;
  otherExperimentId = (
    await prisma.experiment.create({
      data: { name: 'Other', species: 'Soybean', accession_id: other.id },
    })
  ).id;
});

afterAll(async () => {
  await prisma.experiment.deleteMany();
  await prisma.plantAccessionMappings.deleteMany();
  await prisma.accessions.deleteMany();
  await prisma.$disconnect();
  fs.rmSync(path.dirname(privateDbPath), { recursive: true, force: true });
});

describe('db:accessions:getAccessionNameByBarcode', () => {
  it('finds the accession for the barcode as the file spells it', async () => {
    expect(await lookup('STL-004', experimentId)).toEqual({
      success: true,
      data: 'Col-0',
    });
  });

  it('ignores case: a lowercase barcode finds an uppercase plant', async () => {
    expect((await lookup('stl-004', experimentId)).data).toBe('Col-0');
  });

  it('ignores case the other way: an uppercase barcode finds a lowercase plant', async () => {
    expect((await lookup('ABC-1', experimentId)).data).toBe('Ler');
  });

  it('prefers an exact match over a case-only match', async () => {
    expect((await lookup('MIX-1', experimentId)).data).toBe('Upper');
    expect((await lookup('mix-1', experimentId)).data).toBe('Lower');
  });

  it("searches only the experiment's own file", async () => {
    expect((await lookup('OTH-1', experimentId)).data).toBeNull();
    expect((await lookup('oth-1', otherExperimentId)).data).toBe('Other');
  });

  it('returns null for a barcode not in the file', async () => {
    expect((await lookup('NOPE-9', experimentId)).data).toBeNull();
  });
});
