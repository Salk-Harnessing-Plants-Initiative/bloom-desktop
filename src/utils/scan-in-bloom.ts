/**
 * Whether a scan is already in Bloom, so it can't be deleted on the station (#555).
 * Deleting only marks a scan deleted here; Bloom keeps it. A scan counts as in Bloom
 * when any frame is `uploaded` or `uploading`. Frames that are `pending` or `failed`
 * don't count: a delete loses nothing, and the same-day check on the next upload
 * catches a frame that did reach Bloom. Shared by the delete handler and both pages.
 */

/** Frame statuses that mean the frame is, or may be, in Bloom. */
const IN_BLOOM_STATUSES: ReadonlySet<string> = new Set([
  'uploaded',
  'uploading',
]);

/** Shown when a scan can't be deleted because it is in Bloom. */
export const SCAN_IN_BLOOM_DELETE_MESSAGE =
  "This scan is already in Bloom, so it can't be deleted here. Ask an admin to remove it in Bloom first.";

export function isScanInBloom(
  images: ReadonlyArray<{ status: string }>
): boolean {
  return images.some((image) => IN_BLOOM_STATUSES.has(image.status));
}
