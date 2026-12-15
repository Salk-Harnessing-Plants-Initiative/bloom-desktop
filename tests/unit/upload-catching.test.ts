/**
 * Bloom's per-frame calls, made safe to throw (#550): with the real bloom-fs
 * uploadImages, one frame that throws must not stop the others being reported.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { uploadImages } from '@salk-harnessing-plants-initiative/bloom-fs';
import type {
  SupabaseUploader,
  SupabaseStore,
} from '@salk-harnessing-plants-initiative/bloom-js';
import {
  catchingStore,
  catchingUploader,
} from '../../src/main/upload-catching';

const FRAMES = 8;
const BAD_FRAME = 2;

let dir: string;
let paths: string[];

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-catching-'));
  paths = Array.from({ length: FRAMES }, (_, i) => {
    const p = path.join(dir, `${String(i + 1).padStart(3, '0')}.png`);
    fs.writeFileSync(p, 'not a real png');
    return p;
  });
});

function fakeStore(throwOn: (index: number) => boolean) {
  let next = 0;
  return {
    insertImageMetadata: vi.fn(async (m: { frame_number: number }) => {
      if (throwOn(m.frame_number - 1)) throw new Error('Bloom said no');
      next += 1;
      return { created: next, error: null };
    }),
    updateImageMetadata: vi.fn(async () => ({ error: null })),
  } as unknown as SupabaseStore;
}

function fakeUploader() {
  return {
    uploadImage: vi.fn(async () => ({ error: null })),
  } as unknown as SupabaseUploader;
}

function metadata() {
  return paths.map((_, i) => ({ frame_number: i + 1 }));
}

async function run(store: SupabaseStore, uploader: SupabaseUploader) {
  const reported: { index: number; error: unknown }[] = [];
  let threw = false;
  try {
    await uploadImages(paths, metadata() as never, uploader, store, {
      nWorkers: 4,
      result: (index: number, _m: unknown, _c: unknown, error: unknown) => {
        reported.push({ index, error });
      },
    } as never);
  } catch {
    threw = true;
  }
  return { reported, threw };
}

describe('catchingStore / catchingUploader (#550)', () => {
  it('without the wrappers, one throw stops the call and frames go unreported', async () => {
    const { reported, threw } = await run(
      fakeStore((i) => i === BAD_FRAME),
      fakeUploader()
    );
    expect(threw).toBe(true);
    expect(reported.length).toBeLessThan(FRAMES);
  });

  it('with the wrappers, every frame is reported and the bad one has an error', async () => {
    const { reported, threw } = await run(
      catchingStore(fakeStore((i) => i === BAD_FRAME)),
      catchingUploader(fakeUploader())
    );
    expect(threw).toBe(false);
    expect(reported.map((r) => r.index).sort((a, b) => a - b)).toEqual(
      Array.from({ length: FRAMES }, (_, i) => i)
    );
    const bad = reported.find((r) => r.index === BAD_FRAME);
    expect((bad?.error as Error).message).toBe('Bloom said no');
    expect(reported.filter((r) => r.error).length).toBe(1);
  });

  it('turns a throw from the file upload into an error result', async () => {
    const uploader = {
      uploadImage: vi.fn(async () => {
        throw new Error('network down');
      }),
    } as unknown as SupabaseUploader;
    const result = await catchingUploader(uploader).uploadImage(
      'a',
      'b',
      'images'
    );
    expect((result.error as unknown as Error).message).toBe('network down');
  });

  it('turns a throw from the status update into an error result', async () => {
    const store = {
      updateImageMetadata: vi.fn(async () => {
        throw new Error('timeout');
      }),
    } as unknown as SupabaseStore;
    const result = await catchingStore(store).updateImageMetadata(1, {
      object_path: 'x',
      status: 'SUCCESS',
    });
    expect((result.error as unknown as Error).message).toBe('timeout');
  });

  it('passes normal results through unchanged', async () => {
    const store = fakeStore(() => false);
    const result = await catchingStore(store).insertImageMetadata({
      frame_number: 1,
    } as never);
    expect(result).toEqual({ created: 1, error: null });
  });
});
