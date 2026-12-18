/**
 * Progress of one image download: percent of bytes copied, files, GB, and a
 * rough time left once there is enough copying to judge the speed.
 */

import type { RunningDownload } from '../hooks/useDownloadProgress';

/** Show a time left only after this much copying has been seen. */
export const TIME_LEFT_AFTER_MS = 5000;

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

export function formatTimeLeft(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'under a minute left';
  if (minutes < 60) return `about ${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  return `about ${hours} h ${minutes % 60} min left`;
}

export function DownloadProgressBar({
  label,
  download,
  now = Date.now(),
}: {
  label: string;
  download: RunningDownload;
  now?: number;
}) {
  const { filesDone, filesTotal, bytesDone, bytesTotal } = download.progress;
  const fraction =
    bytesTotal > 0
      ? bytesDone / bytesTotal
      : filesTotal > 0
        ? filesDone / filesTotal
        : 0;
  const percent = Math.min(100, Math.floor(fraction * 100));

  const elapsed = now - download.seenAt;
  const copiedSinceSeen = bytesDone - download.bytesAtSeen;
  const timeLeft =
    elapsed >= TIME_LEFT_AFTER_MS && copiedSinceSeen > 0
      ? formatTimeLeft((bytesTotal - bytesDone) / (copiedSinceSeen / elapsed))
      : null;

  return (
    <div data-testid="download-progress" className="mb-2 last:mb-0">
      <div className="flex justify-between text-xs font-medium text-gray-600 mb-1">
        <span>{label}</span>
        <span>
          {percent}% · {filesDone.toLocaleString()} of{' '}
          {filesTotal.toLocaleString()} files · {gb(bytesDone)} of{' '}
          {gb(bytesTotal)}
          {timeLeft ? ` · ${timeLeft}` : ''}
        </span>
      </div>
      <div
        className="w-full bg-gray-200 rounded-full h-3"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div
          className="h-3 rounded-full transition-all duration-300 bg-blue-500"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
