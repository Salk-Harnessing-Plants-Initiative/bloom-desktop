import { useEffect, useState } from 'react';

/**
 * Whether a GraviScan scan is starting or running, for pages that must not
 * do certain things during one: Browse (Download, Box backup), the sidebar
 * and the Home guide (Metadata, Experiments), Experiment Details (Link,
 * Unlink).
 *
 * Asks the main process once on mount, and again each time it announces a
 * change of scan activity: a start accepted, a start failed, a session set
 * or cleared — whatever the mode or outcome, and whether or not a QR check
 * runs (#584). Never polled. With `enabled` false (another app mode, where
 * the GraviScan API may not exist) it does nothing and reports false.
 */
export function useGraviScanActive(enabled = true): boolean {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const gravi = window.electron.gravi;
    let mounted = true;

    const refresh = () => {
      gravi
        .getScanActivity()
        .then((result) => {
          // A failed request keeps the last answer.
          if (mounted && result.success) setBusy(result.data.busy);
        })
        .catch((error: unknown) => {
          console.error(
            '[GraviScan] Scan activity check failed:',
            error instanceof Error ? error.message : 'Unknown error'
          );
        });
    };

    refresh();
    const stopListening = gravi.onScanActivityChanged(refresh);
    return () => {
      mounted = false;
      stopListening();
    };
  }, [enabled]);

  return enabled && busy;
}
