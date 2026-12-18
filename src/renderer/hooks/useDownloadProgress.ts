/**
 * Image downloads that are copying files now, from the main process's
 * graviscan:download-progress events. A download appears with its first event
 * and disappears with its last (every file done).
 */

import { useEffect, useState } from 'react';
import type { DownloadProgress } from '../../types/graviscan';

export interface RunningDownload {
  progress: DownloadProgress;
  /** When this page first saw the download, and how far it was then. */
  seenAt: number;
  bytesAtSeen: number;
}

/** One download per experiment and wave ('all' for every wave). */
export function downloadKey(experimentId: string, waveNumber?: number) {
  return `${experimentId}:${waveNumber ?? 'all'}`;
}

export function useDownloadProgress(): Map<string, RunningDownload> {
  const [downloads, setDownloads] = useState<Map<string, RunningDownload>>(
    () => new Map()
  );

  useEffect(
    () =>
      window.electron.graviscan.onDownloadProgress((progress) => {
        setDownloads((current) => {
          const next = new Map(current);
          const key = downloadKey(progress.experimentId, progress.waveNumber);
          if (progress.filesDone >= progress.filesTotal) {
            next.delete(key);
          } else {
            const seen = current.get(key);
            next.set(key, {
              progress,
              seenAt: seen?.seenAt ?? Date.now(),
              bytesAtSeen: seen?.bytesAtSeen ?? progress.bytesDone,
            });
          }
          return next;
        });
      }),
    []
  );

  return downloads;
}
