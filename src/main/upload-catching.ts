/**
 * Bloom's per-frame calls, made safe to throw (#550).
 *
 * bloom-fs runs four upload workers together. If one frame's call throws (Bloom
 * refusing the row, a network drop, a bad PNG), the whole upload call stops, but
 * the other workers keep uploading frames whose results are never reported. Those
 * frames are marked failed here and sent again on retry, so Bloom gets them twice.
 *
 * These wrappers turn a throw into the same `{ error }` result Bloom gives for an
 * ordinary failure, so bloom-fs reports every frame and the upload never stops early.
 */

import type {
  SupabaseUploader,
  SupabaseStore,
} from '@salk-harnessing-plants-initiative/bloom-js';

type StoreError = Awaited<
  ReturnType<SupabaseStore['insertImageMetadata']>
>['error'];
type UploaderError = Awaited<
  ReturnType<SupabaseUploader['uploadImage']>
>['error'];

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Unknown error');
}

/** The store, with insert and update never throwing. */
export function catchingStore(store: SupabaseStore): SupabaseStore {
  const safe = Object.create(store) as SupabaseStore;
  safe.insertImageMetadata = async (metadata) => {
    try {
      return await store.insertImageMetadata(metadata);
    } catch (error) {
      return { created: null, error: asError(error) as unknown as StoreError };
    }
  };
  safe.updateImageMetadata = async (imageId, fields) => {
    try {
      return await store.updateImageMetadata(imageId, fields);
    } catch (error) {
      return { error: asError(error) as unknown as StoreError };
    }
  };
  return safe;
}

/** The uploader, with uploadImage never throwing. */
export function catchingUploader(uploader: SupabaseUploader): SupabaseUploader {
  const safe = Object.create(uploader) as SupabaseUploader;
  safe.uploadImage = async (src, dst, bucket, opts) => {
    try {
      return await uploader.uploadImage(src, dst, bucket, opts);
    } catch (error) {
      return { error: asError(error) as unknown as UploaderError };
    }
  };
  return safe;
}
