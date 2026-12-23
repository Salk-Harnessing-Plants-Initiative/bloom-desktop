// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Downloading images is refused while a scan session is running: the
 * download reads from the same disk the scan is writing to.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/main/graviscan/image-handlers', () => ({
  getOutputDir: vi
    .fn()
    .mockReturnValue({ success: true, path: '/home/user/.bloom/graviscan' }),
  downloadImages: vi
    .fn()
    .mockResolvedValue({ success: true, total: 2, copied: 2, errors: [] }),
}));

import * as imageHandlers from '../../../src/main/graviscan/image-handlers';
import {
  registerGraviScanHandlers,
  _resetRegistration,
  DOWNLOAD_DURING_SCAN,
} from '../../../src/main/graviscan/register-handlers';

function createMockIpcMain() {
  const handlers = new Map<string, (...args: any[]) => any>();
  return {
    handle: vi.fn((channel: string, handler: (...args: any[]) => any) => {
      handlers.set(channel, handler);
    }),
    invoke: (channel: string, ...args: unknown[]) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`No handler for ${channel}`);
      return handler({}, ...args);
    },
  };
}

const PARAMS = { experimentId: 'exp-1', experimentName: 'Exp 1' };

describe('graviscan:download-images during a scan', () => {
  let ipc: ReturnType<typeof createMockIpcMain>;
  let session: { isActive: boolean; isTest?: boolean } | null;

  beforeEach(() => {
    vi.clearAllMocks();
    _resetRegistration();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    session = null;
    ipc = createMockIpcMain();
    registerGraviScanHandlers(
      ipc as any,
      {} as any,
      () => null,
      { getScanSession: vi.fn(() => session as any), setScanSession: vi.fn() },
      vi.fn(() => null) as any
    );
  });

  it('is refused, without reading any file, while a session is active', async () => {
    session = { isActive: true };

    expect(await ipc.invoke('graviscan:download-images', PARAMS)).toEqual({
      success: false,
      error: DOWNLOAD_DURING_SCAN,
    });
    expect(DOWNLOAD_DURING_SCAN).toBe(
      'A scan is in progress. Download the images once it has finished.'
    );
    expect(imageHandlers.downloadImages).not.toHaveBeenCalled();
  });

  it('is refused while a test scan is running', async () => {
    session = { isActive: true, isTest: true };

    const result = await ipc.invoke('graviscan:download-images', PARAMS);

    expect(result.success).toBe(false);
    expect(imageHandlers.downloadImages).not.toHaveBeenCalled();
  });

  it('runs as before when no session is active', async () => {
    const result = await ipc.invoke('graviscan:download-images', PARAMS);

    expect(result.success).toBe(true);
    expect(imageHandlers.downloadImages).toHaveBeenCalledWith(
      {},
      PARAMS,
      expect.any(Function)
    );
  });

  it('runs once the session has ended', async () => {
    session = { isActive: false };

    const result = await ipc.invoke('graviscan:download-images', PARAMS);

    expect(result.success).toBe(true);
    expect(imageHandlers.downloadImages).toHaveBeenCalled();
  });
});
