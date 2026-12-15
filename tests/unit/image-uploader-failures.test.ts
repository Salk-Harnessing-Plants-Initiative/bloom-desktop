/**
 * ImageUploader: a scan with no accession isn't sent, and a failed upload never
 * leaves frames at 'uploading' (#550).
 */
import { describe, it, expect, beforeEach, vi, Mock } from 'vitest';
import type { ImageStatus } from '../../src/types/database';

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }));
vi.mock('@salk-harnessing-plants-initiative/bloom-js', () => ({
  SupabaseUploader: vi.fn(),
  SupabaseStore: vi.fn(),
}));
vi.mock('@salk-harnessing-plants-initiative/bloom-fs', () => ({
  uploadImages: vi.fn(),
  concurrentMap: vi.fn(),
}));
vi.mock('../../src/main/config-store', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/main/config-store')>();
  return {
    loadEnvConfig: vi.fn(),
    getScansDir: vi.fn(),
    isBloomConnected: actual.isBloomConnected,
    BLOOM_OFF_MESSAGE: actual.BLOOM_OFF_MESSAGE,
  };
});

import { createClient } from '@supabase/supabase-js';
import {
  uploadImages,
  concurrentMap,
} from '@salk-harnessing-plants-initiative/bloom-fs';
import { loadEnvConfig, getScansDir } from '../../src/main/config-store';
import {
  ImageUploader,
  NO_ACCESSION_MESSAGE,
} from '../../src/main/image-uploader';
import {
  DELETED_SAME_DAY_SCAN_MESSAGE,
  SAME_DAY_CHECK_FAILED_MESSAGE,
  SAME_DAY_SCAN_MESSAGE,
} from '../../src/main/same-day-scan';

type ResultFn = (
  index: number,
  m: unknown,
  created: number | null,
  error: unknown
) => void;

const FRAMES = 4;

function makeScan(accession: string | null) {
  return {
    id: 'scan-1',
    plant_id: 'Bn9-23',
    accession_name: accession,
    wave_number: 1,
    plant_age_days: 7,
    capture_date: new Date('2026-12-11T09:04:00Z'),
    scanner_name: 'SlowScanner',
    num_frames: FRAMES,
    deleted: false,
    experiment: { id: 'e', name: 'Canola', species: 'Canola', scientist: null },
    phenotyper: { id: 'p', name: 'P', email: 'p@x' },
    cylinderPlant: null,
    images: Array.from({ length: FRAMES }, (_, i) => ({
      id: `img-${i + 1}`,
      scan_id: 'scan-1',
      frame_number: i + 1,
      path: `/scans/s/${String(i + 1).padStart(3, '0')}.png`,
      status: 'pending' as ImageStatus,
    })),
  };
}

describe('ImageUploader failures (#550)', () => {
  let statuses: Map<string, ImageStatus>;
  // What the same-day query returns (#552): no rows, one row, or a throw.
  let sameDayRows: { deleted: boolean }[] | Error;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any;

  async function uploader(accession: string | null) {
    const scan = makeScan(accession);
    statuses = new Map(scan.images.map((i) => [i.id, i.status]));
    prisma = {
      scan: {
        findUnique: vi.fn().mockResolvedValue(scan),
      },
      $queryRawUnsafe: vi.fn(async () => {
        if (sameDayRows instanceof Error) throw sameDayRows;
        return sameDayRows;
      }),
      image: {
        update: vi.fn(
          async (args: {
            where: { id: string };
            data: { status: ImageStatus };
          }) => {
            statuses.set(args.where.id, args.data.status);
            return {};
          }
        ),
      },
    };
    const u = new ImageUploader(prisma);
    await u.authenticate();
    return u;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    sameDayRows = [];
    (loadEnvConfig as Mock).mockReturnValue({
      scans_dir: '/scans',
      bloom_api_url: 'https://bloom.example',
      bloom_scanner_username: 'u@x',
      bloom_scanner_password: 'pw',
      bloom_anon_key: 'k',
    });
    (getScansDir as Mock).mockReturnValue('/scans');
    (createClient as Mock).mockReturnValue({
      auth: {
        signInWithPassword: vi.fn().mockResolvedValue({ error: null }),
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => ({
              data: { object_path: 'cyl-images/f.png' },
              error: null,
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          list: async () => ({ data: [{ name: 'f.png' }], error: null }),
        }),
      },
    });
    (concurrentMap as Mock).mockImplementation(
      async (
        items: unknown[],
        _n: number,
        fn: (item: unknown, i: number) => Promise<unknown>
      ) => {
        for (let i = 0; i < items.length; i++) await fn(items[i], i);
      }
    );
  });

  it.each([null, '', '   '])(
    'refuses a scan with no accession (%j) without sending it or changing a frame',
    async (accession) => {
      const u = await uploader(accession);

      const result = await u.uploadScan('scan-1');

      expect(uploadImages).not.toHaveBeenCalled();
      expect(result.success).toBe(false);
      expect(result.errors).toEqual([NO_ACCESSION_MESSAGE]);
      expect(prisma.image.update).not.toHaveBeenCalled();
      expect([...statuses.values()]).toEqual(Array(FRAMES).fill('pending'));
    }
  );

  it('says what to do about a missing accession', () => {
    expect(NO_ACCESSION_MESSAGE).toBe(
      "This scan has no accession. Add the plant's accession, then upload again."
    );
  });

  it("sets every frame to 'failed' when uploadImages throws before recording any", async () => {
    (uploadImages as Mock).mockRejectedValue(
      new Error('missing accession_name')
    );
    const u = await uploader('Bn9-23');

    const result = await u.uploadScan('scan-1');

    expect(result.success).toBe(false);
    expect(result.failed).toBe(FRAMES);
    expect(result.errors).toContain('missing accession_name');
    expect([...statuses.values()]).toEqual(Array(FRAMES).fill('failed'));
  });

  it("keeps recorded frames' outcomes and fails the rest when uploadImages throws part-way", async () => {
    (uploadImages as Mock).mockImplementation(
      async (
        _p: string[],
        _m: unknown[],
        _u: unknown,
        _s: unknown,
        opts: { result: ResultFn }
      ) => {
        opts.result(0, {}, 101, null);
        opts.result(1, {}, 102, null);
        throw new Error('network down');
      }
    );
    const u = await uploader('Bn9-23');

    const result = await u.uploadScan('scan-1');

    expect(statuses.get('img-1')).toBe('uploaded');
    expect(statuses.get('img-2')).toBe('uploaded');
    expect(statuses.get('img-3')).toBe('failed');
    expect(statuses.get('img-4')).toBe('failed');
    expect(result.uploaded).toBe(2);
    expect(result.failed).toBe(2);
    expect(result.errors).toContain('network down');
    expect([...statuses.values()]).not.toContain('uploading');
  });

  it("leaves no frame at 'uploading' when a normal upload succeeds", async () => {
    (uploadImages as Mock).mockImplementation(
      async (
        _p: string[],
        m: unknown[],
        _u: unknown,
        _s: unknown,
        opts: { result: ResultFn }
      ) => {
        for (let i = 0; i < m.length; i++) opts.result(i, {}, 200 + i, null);
      }
    );
    const u = await uploader('Bn9-23');

    const result = await u.uploadScan('scan-1');

    expect(result.success).toBe(true);
    expect([...statuses.values()]).toEqual(Array(FRAMES).fill('uploaded'));
  });

  describe('Bloom answers "already done" (#552)', () => {
    // Frames 1-2 are new; Bloom already has frames 3-4 (no id, no error).
    function bloomAlreadyHasLastTwo() {
      (uploadImages as Mock).mockImplementation(
        async (
          _p: string[],
          _m: unknown[],
          _u: unknown,
          _s: unknown,
          opts: { result: ResultFn }
        ) => {
          opts.result(0, {}, 301, null);
          opts.result(1, {}, 302, null);
          opts.result(2, {}, null, null);
          opts.result(3, {}, null, null);
        }
      );
    }

    it("marks frames Bloom already has as 'uploaded' and counts them", async () => {
      bloomAlreadyHasLastTwo();
      const u = await uploader('Bn9-23');

      const result = await u.uploadScan('scan-1');

      expect(result.success).toBe(true);
      expect(result.uploaded).toBe(FRAMES);
      expect(result.failed).toBe(0);
      expect([...statuses.values()]).toEqual(Array(FRAMES).fill('uploaded'));
    });

    it('fails them with the same-day message when another scan of the plant is from the same day', async () => {
      bloomAlreadyHasLastTwo();
      sameDayRows = [{ deleted: false }];
      const u = await uploader('Bn9-23');

      const result = await u.uploadScan('scan-1');

      expect(statuses.get('img-1')).toBe('uploaded');
      expect(statuses.get('img-2')).toBe('uploaded');
      expect(statuses.get('img-3')).toBe('failed');
      expect(statuses.get('img-4')).toBe('failed');
      expect(result.failed).toBe(2);
      expect(result.errors).toEqual([
        `Image img-3: ${SAME_DAY_SCAN_MESSAGE}`,
        `Image img-4: ${SAME_DAY_SCAN_MESSAGE}`,
      ]);
    });

    it('fails them with the "you deleted" message when the same-day scan was deleted here', async () => {
      bloomAlreadyHasLastTwo();
      sameDayRows = [{ deleted: true }];
      const u = await uploader('Bn9-23');

      const result = await u.uploadScan('scan-1');

      expect(statuses.get('img-3')).toBe('failed');
      expect(statuses.get('img-4')).toBe('failed');
      expect(result.errors).toEqual([
        `Image img-3: ${DELETED_SAME_DAY_SCAN_MESSAGE}`,
        `Image img-4: ${DELETED_SAME_DAY_SCAN_MESSAGE}`,
      ]);
    });

    it('fails them with the "couldn\'t check" message when the same-day check fails', async () => {
      bloomAlreadyHasLastTwo();
      sameDayRows = new Error('database is locked');
      const err = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      const u = await uploader('Bn9-23');

      const result = await u.uploadScan('scan-1');

      expect(statuses.get('img-1')).toBe('uploaded');
      expect(statuses.get('img-3')).toBe('failed');
      expect(result.errors).toEqual([
        `Image img-3: ${SAME_DAY_CHECK_FAILED_MESSAGE}`,
        `Image img-4: ${SAME_DAY_CHECK_FAILED_MESSAGE}`,
      ]);
      err.mockRestore();
    });

    it('reports the scan as failed when Bloom kept another same-day scan for every frame', async () => {
      (uploadImages as Mock).mockImplementation(
        async (
          _p: string[],
          m: unknown[],
          _u: unknown,
          _s: unknown,
          opts: { result: ResultFn }
        ) => {
          for (let i = 0; i < m.length; i++) opts.result(i, {}, null, null);
        }
      );
      sameDayRows = [{ deleted: false }];
      const u = await uploader('Bn9-23');

      const result = await u.uploadScan('scan-1');

      expect(result.success).toBe(false);
      expect(result.uploaded).toBe(0);
      expect([...statuses.values()]).toEqual(Array(FRAMES).fill('failed'));
    });

    it("doesn't look for a same-day scan when Bloom took every frame", async () => {
      (uploadImages as Mock).mockImplementation(
        async (
          _p: string[],
          m: unknown[],
          _u: unknown,
          _s: unknown,
          opts: { result: ResultFn }
        ) => {
          for (let i = 0; i < m.length; i++) opts.result(i, {}, 400 + i, null);
        }
      );
      const u = await uploader('Bn9-23');

      await u.uploadScan('scan-1');

      expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
    });

    it("still fails a frame with no id when there's an error", async () => {
      (uploadImages as Mock).mockImplementation(
        async (
          _p: string[],
          m: unknown[],
          _u: unknown,
          _s: unknown,
          opts: { result: ResultFn }
        ) => {
          for (let i = 0; i < m.length; i++)
            opts.result(i, {}, null, new Error('Bloom said no'));
        }
      );
      const u = await uploader('Bn9-23');

      const result = await u.uploadScan('scan-1');

      expect([...statuses.values()]).toEqual(Array(FRAMES).fill('failed'));
      expect(result.errors[0]).toBe('Image img-1: Bloom said no');
    });
  });
});
