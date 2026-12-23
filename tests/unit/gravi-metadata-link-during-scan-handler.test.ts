/**
 * db:experiments:linkGraviMetadata and unlinkGraviMetadata are refused while
 * a GraviScan scan is busy, for any wave, without touching the database: the
 * end-of-session QR check reads the wave's metadata link (#584).
 *
 * The database here is a stand-in that records every access, so a refusal
 * can be checked to happen before any read or write.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { handlers, holder } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  holder: { db: null as unknown, touched: [] as string[] },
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
import { METADATA_LINK_DURING_SCAN } from '../../src/types/graviscan';

/** Any model and method resolves to null, and is recorded. */
holder.db = new Proxy(
  {},
  {
    get: (_target, model: string) =>
      new Proxy(
        {},
        {
          get: (_t, method: string) => () => {
            holder.touched.push(`${model}.${method}`);
            return Promise.resolve(null);
          },
        }
      ),
  }
);

type Result = { success: boolean; error?: string };
const call = (channel: string, ...args: unknown[]) =>
  handlers.get(channel)!({}, ...args) as Promise<Result>;

let busy = false;

describe('wave metadata link and unlink during a GraviScan scan', () => {
  beforeEach(() => {
    handlers.clear();
    holder.touched = [];
    busy = false;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    registerDatabaseHandlers({
      markMetadataDeleted: () => undefined,
      isGraviScanBusy: () => busy,
    });
  });

  it('says what to do', () => {
    expect(METADATA_LINK_DURING_SCAN).toBe(
      'A scan is in progress. Link or unlink wave metadata once it has finished.'
    );
  });

  it('refuses a link while a scan is busy, before touching the database', async () => {
    busy = true;
    expect(
      await call('db:experiments:linkGraviMetadata', 'exp-1', 3, 'acc-1')
    ).toEqual({ success: false, error: METADATA_LINK_DURING_SCAN });
    expect(holder.touched).toEqual([]);
  });

  it('refuses an unlink while a scan is busy, before touching the database', async () => {
    busy = true;
    expect(
      await call('db:experiments:unlinkGraviMetadata', 'exp-1', 0)
    ).toEqual({ success: false, error: METADATA_LINK_DURING_SCAN });
    expect(holder.touched).toEqual([]);
  });

  it('runs as before when no scan is busy', async () => {
    const link = await call(
      'db:experiments:linkGraviMetadata',
      'exp-1',
      3,
      'acc-1'
    );
    const unlink = await call('db:experiments:unlinkGraviMetadata', 'exp-1', 0);

    // The stand-in finds no experiment and no link: the usual errors, which
    // shows the request reached the database.
    expect(link.error).toBe('Experiment not found: exp-1');
    expect(unlink.error).toMatch(/Nothing to unlink/);
    expect(holder.touched.length).toBeGreaterThan(0);
  });

  it('runs as before when no GraviScan check is given (CylinderScan mode)', async () => {
    handlers.clear();
    registerDatabaseHandlers({ markMetadataDeleted: () => undefined });

    const link = await call(
      'db:experiments:linkGraviMetadata',
      'exp-1',
      3,
      'acc-1'
    );
    expect(link.error).toBe('Experiment not found: exp-1');
  });
});
