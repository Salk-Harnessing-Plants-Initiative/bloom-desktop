import { describe, it, expect } from 'vitest';
import {
  scanUploadResponse,
  batchUploadResponse,
} from '../../src/main/scan-upload-response';
import type { UploadResult } from '../../src/main/image-uploader';

function result(over: Partial<UploadResult> = {}): UploadResult {
  return {
    success: true,
    scanId: 'scan-1',
    uploaded: 72,
    failed: 0,
    total: 72,
    errors: [],
    ...over,
  };
}

describe('scanUploadResponse (#550)', () => {
  it('reports success when the scan uploaded', () => {
    const r = result();
    expect(scanUploadResponse(r)).toEqual({ success: true, data: r });
  });

  it('reports failure with the reason when the scan was refused', () => {
    const r = result({
      success: false,
      uploaded: 0,
      total: 0,
      errors: ['This scan has no accession.'],
    });
    expect(scanUploadResponse(r)).toEqual({
      success: false,
      error: 'This scan has no accession.',
      data: r,
    });
  });

  it('keeps just the reason from an image error', () => {
    const r = result({
      success: false,
      uploaded: 70,
      failed: 2,
      errors: ['Image abc: {"message":"missing accession_name"}'],
    });
    expect(scanUploadResponse(r).error).toBe('missing accession_name');
  });

  it('still reports failure when the uploader gave no reason', () => {
    const r = result({ success: false, failed: 3, errors: [] });
    expect(scanUploadResponse(r)).toMatchObject({
      success: false,
      error: 'Upload failed',
    });
  });
});

describe('batchUploadResponse (#550)', () => {
  it('reports success when every scan uploaded', () => {
    const rs = [result(), result({ scanId: 'scan-2' })];
    expect(batchUploadResponse(rs)).toEqual({ success: true, data: rs });
  });

  it('reports how many scans failed and the first reason', () => {
    const rs = [
      result(),
      result({
        scanId: 'scan-2',
        success: false,
        errors: ['This scan has no accession.'],
      }),
      result({
        scanId: 'scan-3',
        success: false,
        errors: ['Image x: network down'],
      }),
    ];
    expect(batchUploadResponse(rs)).toEqual({
      success: false,
      error: '2 of 3 scans did not upload. This scan has no accession.',
      data: rs,
    });
  });
});
