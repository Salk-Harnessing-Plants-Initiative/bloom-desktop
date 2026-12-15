/**
 * db:experiments:create and db:experiments:attachAccession refuse an accession
 * file with no plants for a CylinderScan experiment (#550). GraviScan
 * experiments link metadata files, which have no plant mappings, so they are
 * not checked. Runs on a copy of the migrated template database.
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
import { EMPTY_ACCESSION_MESSAGE } from '../../src/main/experiment-accession-rule';

const privateDbPath =
  fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-empty-accession-db-')) +
  path.sep +
  'dev.db';
fs.copyFileSync(TEMPLATE_DB_ABSOLUTE_PATH, privateDbPath);
const prisma = new PrismaClient({
  datasources: { db: { url: `file:${privateDbPath}` } },
});
holder.db = prisma;

type Result = { success: boolean; error?: string; data?: { id: string } };
const call = (channel: string, ...args: unknown[]) =>
  handlers.get(channel)!({}, ...args) as Promise<Result>;

const accessionFile = (name: string, barcodes: string[]) =>
  prisma.accessions.create({
    data: {
      name,
      mappings: {
        create: barcodes.map((plant_barcode) => ({
          plant_barcode,
          accession_name: plant_barcode,
        })),
      },
    },
  });

const experiment = (experiment_type: string, accession_id?: string) =>
  prisma.experiment.create({
    data: { name: 'Canola', species: 'Canola', experiment_type, accession_id },
  });

beforeAll(async () => {
  await prisma.$connect();
  registerDatabaseHandlers({ markMetadataDeleted: () => undefined });
});
afterAll(async () => {
  await prisma.$disconnect();
  fs.rmSync(path.dirname(privateDbPath), { recursive: true, force: true });
});
beforeEach(async () => {
  await prisma.experiment.deleteMany();
  await prisma.plantAccessionMappings.deleteMany();
  await prisma.accessions.deleteMany();
});

describe('empty accession files (#550)', () => {
  it('says how to fix it', () => {
    expect(EMPTY_ACCESSION_MESSAGE).toBe(
      'This accession file has no plants. Upload the spreadsheet on the Accessions page, then attach it.'
    );
  });

  describe('db:experiments:attachAccession', () => {
    it('refuses an empty file for a CylinderScan experiment, and keeps its file', async () => {
      const good = await accessionFile('good.xlsx', ['Bn9-23']);
      const empty = await accessionFile('2026-11-30 STL canola', []);
      const exp = await experiment('cylinderscan', good.id);

      const result = await call(
        'db:experiments:attachAccession',
        exp.id,
        empty.id
      );

      expect(result).toEqual({
        success: false,
        error: EMPTY_ACCESSION_MESSAGE,
      });
      const after = await prisma.experiment.findUnique({
        where: { id: exp.id },
      });
      expect(after?.accession_id).toBe(good.id);
    });

    it('attaches a file with plants', async () => {
      const file = await accessionFile('canola.xlsx', ['Bn9-23']);
      const exp = await experiment('cylinderscan');

      const result = await call(
        'db:experiments:attachAccession',
        exp.id,
        file.id
      );

      expect(result.success).toBe(true);
      const after = await prisma.experiment.findUnique({
        where: { id: exp.id },
      });
      expect(after?.accession_id).toBe(file.id);
    });

    it('attaches a GraviScan metadata file with no plant mappings to a GraviScan experiment', async () => {
      const metadata = await accessionFile('gravi-metadata.xlsx', []);
      const exp = await experiment('graviscan');

      const result = await call(
        'db:experiments:attachAccession',
        exp.id,
        metadata.id
      );

      expect(result.success).toBe(true);
    });
  });

  describe('db:experiments:create', () => {
    const createWith = (experiment_type: string, accessionId: string) =>
      call('db:experiments:create', {
        name: 'Canola',
        species: 'Canola',
        experiment_type,
        accession: { connect: { id: accessionId } },
      });

    it('refuses a CylinderScan experiment with an empty file, and saves nothing', async () => {
      const empty = await accessionFile('2026-11-30 STL canola', []);

      const result = await createWith('cylinderscan', empty.id);

      expect(result).toEqual({
        success: false,
        error: EMPTY_ACCESSION_MESSAGE,
      });
      expect(await prisma.experiment.count()).toBe(0);
    });

    it('checks an experiment with no type as CylinderScan, the default', async () => {
      const empty = await accessionFile('empty', []);

      const result = await call('db:experiments:create', {
        name: 'Canola',
        species: 'Canola',
        accession_id: empty.id,
      });

      expect(result).toEqual({
        success: false,
        error: EMPTY_ACCESSION_MESSAGE,
      });
    });

    it('creates a CylinderScan experiment with a file that has plants', async () => {
      const file = await accessionFile('canola.xlsx', ['Bn9-23']);

      const result = await createWith('cylinderscan', file.id);

      expect(result.success).toBe(true);
      expect(await prisma.experiment.count()).toBe(1);
    });

    it('creates a GraviScan experiment with a metadata file that has no plant mappings', async () => {
      const metadata = await accessionFile('gravi-metadata.xlsx', []);

      const result = await createWith('graviscan', metadata.id);

      expect(result.success).toBe(true);
    });
  });
});
