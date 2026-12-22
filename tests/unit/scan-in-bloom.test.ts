/**
 * isScanInBloom: a scan with a frame that is uploaded or uploading can't be deleted on
 * the station, because Bloom keeps it (#555).
 */
import { describe, it, expect } from 'vitest';
import { isScanInBloom } from '../../src/utils/scan-in-bloom';

const frames = (...statuses: string[]) =>
  statuses.map((status) => ({ status }));

describe('isScanInBloom (#555)', () => {
  it('is true when any frame is uploaded', () => {
    expect(isScanInBloom(frames('pending', 'uploaded', 'failed'))).toBe(true);
  });

  it('is true when any frame is uploading', () => {
    expect(isScanInBloom(frames('pending', 'uploading'))).toBe(true);
  });

  it('is false when every frame is pending or failed', () => {
    expect(isScanInBloom(frames('pending', 'failed', 'pending'))).toBe(false);
  });

  it('is false for a scan with no frames', () => {
    expect(isScanInBloom([])).toBe(false);
  });
});
