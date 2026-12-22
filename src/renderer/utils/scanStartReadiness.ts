/**
 * Whether Start Scan can be pressed, given each scanner's status (#159).
 *
 * Only scanners with plates selected count. A scanner still connecting
 * (`starting`) blocks the start, with a message naming it. One in error,
 * or one whose worker has stopped, does not: Start Scan starts it again,
 * as on the rig, and scans with the scanners that come up. A
 * `disconnected` one does not either: its worker hasn't been started yet
 * in this app run, and Start Scan starts it.
 */
import type { ScannerPanelState, PlateAssignment } from '../../types/graviscan';

export function startBlockedReason(
  scanners: Pick<
    ScannerPanelState,
    'scannerId' | 'name' | 'connectionStatus'
  >[],
  assignmentsByScanner: Record<string, PlateAssignment[]>
): string | null {
  for (const scanner of scanners) {
    const hasPlates = (assignmentsByScanner[scanner.scannerId] ?? []).some(
      (a) => a.selected
    );
    if (!hasPlates) continue;
    if (scanner.connectionStatus === 'starting') {
      const name = scanner.name || scanner.scannerId;
      return `${name} is still connecting. Start Scan will be available when it's ready.`;
    }
  }
  return null;
}
