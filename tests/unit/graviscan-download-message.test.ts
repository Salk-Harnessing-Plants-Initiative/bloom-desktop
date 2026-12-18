/**
 * What the toast says, and in which colour, for each way a GraviScan
 * download can end.
 */

import { describe, it, expect } from 'vitest';
import { downloadMessage } from '../../src/renderer/graviscan-download';
import type { DownloadImagesResult } from '../../src/types/graviscan';

const params = { experimentId: 'e1', experimentName: 'Exp 1', waveNumber: 1 };
const savedTo = '/media/op/LAB_USB/Exp 1';

const message = (result: Partial<DownloadImagesResult>) =>
  downloadMessage(params, {
    success: false,
    total: 0,
    copied: 0,
    errors: [],
    ...result,
  });

describe('downloadMessage', () => {
  it('says where the images are, and to eject the drive, on success', () => {
    expect(message({ success: true, total: 4, copied: 4, savedTo })).toEqual({
      type: 'success',
      message:
        'Wave 1 of Exp 1: downloaded 4 of 4 images. Saved to /media/op/LAB_USB/Exp 1. Eject the drive before unplugging it.',
    });
  });

  it('is an error, with the eject reminder, when some images were not copied', () => {
    expect(
      message({ total: 4, copied: 3, errors: ['a.tif: ENOENT'], savedTo })
    ).toEqual({
      type: 'error',
      message:
        'Wave 1 of Exp 1: downloaded 3 of 4 images; 1 could not be copied. Saved to /media/op/LAB_USB/Exp 1. Eject the drive before unplugging it.',
    });
  });

  it('says why a download stopped and how far it got', () => {
    expect(
      message({
        reason: 'failed',
        total: 1720,
        copied: 600,
        errors: ['the drive is full'],
        savedTo,
      })
    ).toEqual({
      type: 'error',
      message:
        'Wave 1 of Exp 1: download stopped: the drive is full. 600 of 1720 images were copied before it stopped. Saved to /media/op/LAB_USB/Exp 1.',
    });
  });

  it('does not point at a folder when a stopped download copied nothing', () => {
    expect(
      message({
        reason: 'failed',
        total: 1720,
        copied: 0,
        errors: ['the drive was disconnected or can no longer be written'],
        savedTo,
      })
    ).toEqual({
      type: 'error',
      message:
        'Wave 1 of Exp 1: download stopped: the drive was disconnected or can no longer be written. No images were copied.',
    });
  });

  it('shows a refusal as a warning with its own words', () => {
    expect(
      message({ reason: 'read-only-drive', errors: ['Use another drive.'] })
    ).toEqual({ type: 'warning', message: 'Use another drive.' });
  });

  it('says nothing when the operator closed the folder dialog', () => {
    expect(message({ reason: 'cancelled' })).toBeNull();
  });

  it('says there was nothing to download for an empty wave', () => {
    expect(message({ success: true, savedTo })).toEqual({
      type: 'info',
      message: 'Wave 1 of Exp 1: no image files to download.',
    });
  });

  it('gives one line however many files failed', () => {
    expect(
      message({ total: 3, errors: ['a.tif: EIO', 'b.tif: EIO', 'c.tif: EIO'] })
    ).toEqual({
      type: 'error',
      message:
        'Wave 1 of Exp 1: download failed: a.tif: EIO (and 2 more files could not be copied).',
    });
  });
});
