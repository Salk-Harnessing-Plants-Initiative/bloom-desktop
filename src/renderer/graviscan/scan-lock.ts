/**
 * What is locked while a GraviScan scan is starting or running, in one
 * place so the sidebar, the Home guide, Experiment Details and Capture Scan
 * can't drift apart.
 */

/** Title on each Capture Scan field locked to the running scan's values. */
export const SCAN_LOCKED_HINT = 'Locked while a scan is in progress';

/** Title on links and buttons that can't be used during a scan. */
export const UNAVAILABLE_DURING_SCAN_HINT =
  'Not available while a scan is in progress';

/**
 * Pages that can't be opened during a scan: they change a wave's metadata
 * links, and so its plate assignments, which the running scan relies on.
 */
const ROUTES_UNAVAILABLE_DURING_SCAN: readonly string[] = [
  '/metadata',
  '/experiments',
];

export function isUnavailableDuringScan(route: string): boolean {
  return ROUTES_UNAVAILABLE_DURING_SCAN.includes(route);
}
