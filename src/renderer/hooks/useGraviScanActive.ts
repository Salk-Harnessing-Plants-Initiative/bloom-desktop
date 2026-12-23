import { useEffect, useState } from 'react';

/**
 * Whether a GraviScan scan session (or test scan) is running, for pages
 * that must not do certain things during one: Browse (Download, Box
 * backup), the sidebar and the Home guide (Metadata, Experiments).
 *
 * Asks the main process once on mount, and once more after each session
 * event. It asks rather than guessing from the event, because single
 * scans emit no interval events and the order of events isn't guaranteed.
 * Never polled. With `enabled` false (another app mode, where the GraviScan
 * API may not exist) it does nothing and reports false.
 */
export function useGraviScanActive(enabled = true): boolean {
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const gravi = window.electron.gravi;
    let mounted = true;

    const refresh = () => {
      gravi
        .getScanStatus()
        .then((result) => {
          // A failed request keeps the last answer.
          if (mounted && result.success) setActive(!!result.data?.isActive);
        })
        .catch((error: unknown) => {
          console.error(
            '[GraviScan] Scan status check failed:',
            error instanceof Error ? error.message : 'Unknown error'
          );
        });
    };

    refresh();
    const cleanups = [
      gravi.onScanStarted(refresh),
      gravi.onIntervalStart(refresh),
      gravi.onIntervalComplete(refresh),
      gravi.onCancelled(refresh),
      gravi.onVerifyComplete(refresh),
      gravi.onScanError((data: Record<string, unknown>) => {
        // Only a session-wide error (no plate) can mean the session ended.
        if (!data?.scanner_id && !data?.scannerId) refresh();
      }),
    ];
    return () => {
      mounted = false;
      cleanups.forEach((cleanup) => cleanup?.());
    };
  }, [enabled]);

  return enabled && active;
}
