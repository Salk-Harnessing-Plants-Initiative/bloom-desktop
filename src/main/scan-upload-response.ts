/**
 * The reply Browse Scans gets from Upload and Upload Selected (#550). The uploader
 * reports a refused or failed scan in its result, not by throwing, so the reply must
 * say so too, or the page shows nothing and the user thinks the upload worked.
 */

import type { DatabaseResponse } from '../types/database';
import type { UploadResult } from './image-uploader';
import { readableUploadError } from './scan-upload-all-handlers';

/** Shown when a scan failed but the uploader gave no reason. */
export const UPLOAD_FAILED_MESSAGE = 'Upload failed';

function reason(result: UploadResult): string {
  const first = result.errors[0];
  return first ? readableUploadError(first) : UPLOAD_FAILED_MESSAGE;
}

/** The reply for one scan. */
export function scanUploadResponse(
  result: UploadResult
): DatabaseResponse<UploadResult> {
  if (result.success) return { success: true, data: result };
  return { success: false, error: reason(result), data: result };
}

/** The reply for several scans: how many failed, and the first reason. */
export function batchUploadResponse(
  results: UploadResult[]
): DatabaseResponse<UploadResult[]> {
  const failed = results.filter((r) => !r.success);
  if (failed.length === 0) return { success: true, data: results };
  return {
    success: false,
    error: `${failed.length} of ${results.length} scans did not upload. ${reason(failed[0])}`,
    data: results,
  };
}
