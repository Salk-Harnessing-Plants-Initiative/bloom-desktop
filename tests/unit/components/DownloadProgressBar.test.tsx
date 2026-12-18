import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  DownloadProgressBar,
  TIME_LEFT_AFTER_MS,
  formatTimeLeft,
} from '../../../src/renderer/components/DownloadProgressBar';
import type { RunningDownload } from '../../../src/renderer/hooks/useDownloadProgress';

function running(overrides: Partial<RunningDownload['progress']> = {}) {
  return {
    progress: {
      experimentId: 'exp-1',
      experimentName: 'GA-Root',
      waveNumber: 3,
      done: false,
      filesDone: 860,
      filesTotal: 1720,
      bytesDone: 43e9,
      bytesTotal: 86e9,
      ...overrides,
    },
    seenAt: 0,
    bytesAtSeen: 0,
  };
}

describe('DownloadProgressBar', () => {
  it('shows percent of bytes, files and GB', () => {
    render(
      <DownloadProgressBar
        label="Downloading"
        download={running()}
        now={1000}
      />
    );

    expect(screen.getByTestId('download-progress')).toHaveTextContent(
      '50% · 860 of 1,720 files · 43.0 GB of 86.0 GB'
    );
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '50'
    );
  });

  it('shows a time left only after enough copying to judge the speed', () => {
    const { rerender } = render(
      <DownloadProgressBar
        label="Downloading"
        download={running()}
        now={TIME_LEFT_AFTER_MS - 1}
      />
    );
    expect(screen.getByTestId('download-progress')).not.toHaveTextContent(
      'left'
    );

    // 43 GB in 5 minutes; 43 GB to go takes about 5 more.
    rerender(
      <DownloadProgressBar
        label="Downloading"
        download={running()}
        now={5 * 60_000}
      />
    );
    expect(screen.getByTestId('download-progress')).toHaveTextContent(
      'about 5 min left'
    );
  });

  it('measures speed from when the page first saw the download', () => {
    // Already at 43 GB when seen; 1 GB more in 10 s is 0.1 GB/s for 42 GB.
    const download = {
      ...running({ bytesDone: 44e9 }),
      seenAt: 0,
      bytesAtSeen: 43e9,
    };
    render(
      <DownloadProgressBar
        label="Downloading"
        download={download}
        now={10_000}
      />
    );

    expect(screen.getByTestId('download-progress')).toHaveTextContent(
      'about 7 min left'
    );
  });
});

describe('formatTimeLeft', () => {
  it('rounds to minutes, and hours past an hour', () => {
    expect(formatTimeLeft(20_000)).toBe('under a minute left');
    expect(formatTimeLeft(7 * 60_000)).toBe('about 7 min left');
    expect(formatTimeLeft(125 * 60_000)).toBe('about 2 h 5 min left');
  });
});
