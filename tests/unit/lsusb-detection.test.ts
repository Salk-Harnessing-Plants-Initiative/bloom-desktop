// @vitest-environment node
/**
 * Tests for lsusb-based scanner detection, in particular the hierarchical
 * USB port-path fix: `parseLsusbTree()` used to map each device to a flat
 * port *number*, which collides when a scanner is connected through a USB
 * hub (a hub-attached device's port number can coincide with a
 * directly-connected device's port number on the same bus). The fix builds
 * a hierarchical port path (e.g. "2.3" = port 3 of a hub plugged into port
 * 2) using indentation depth in `lsusb -t` output to track hub nesting.
 *
 * The helpers (`parseLsusb`, `parseLsusbTree`, `buildUsbPort`, ...) are
 * private/unexported, so we test through the public `detectEpsonScannersAsync()`
 * entry point by mocking `child_process`'s `execFile`. There is no synchronous
 * detection: it blocked the main process for up to ~10s (#509).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// This is a COMPLETE-REPLACEMENT factory: anything `lsusb-detection.ts`
// imports from `child_process` must be exported here or the module fails at
// import. `execFile` is driven in Node **callback form**, which is the
// contract the async detection shell depends on.
//
// The shell deliberately does NOT use `util.promisify` here: Node's real
// `execFile` carries a `util.promisify.custom` implementation resolving to
// `{ stdout, stderr }`, while a plain mock does not and resolves to the bare
// first callback value instead. Depending on that difference would make the
// async shell behave one way in production and another under test.
vi.mock('child_process', () => ({
  execFileSync: vi.fn(),
  execFile: vi.fn(),
}));

import { execFileSync, execFile } from 'child_process';
import * as lsusbDetection from '../../src/main/lsusb-detection';
import { detectEpsonScannersAsync } from '../../src/main/lsusb-detection';

const mockExecFileSync = vi.mocked(execFileSync);
const mockExecFile = vi.mocked(execFile);

/**
 * The one shape of `execFile` the async shell actually uses:
 * `(cmd, args, opts, callback)`.
 *
 * Declared rather than cast through `any` so that a change to how the shell
 * invokes `execFile` surfaces here instead of being silently absorbed.
 */
type ExecFileCallbackForm = (
  cmd: string,
  args: string[],
  opts: unknown,
  cb: (error: Error | null, stdout: string, stderr: string) => void
) => void;

/** Install a callback-form `execFile` implementation on the mock. */
function setExecFileImpl(impl: ExecFileCallbackForm) {
  mockExecFile.mockImplementation(impl as unknown as typeof execFile);
}

/** Drive the callback-form `execFile` mock from "what would lsusb print". */
function wireAsyncExecFile(outputFor: (args: string[]) => string) {
  setExecFileImpl((_cmd, args, _opts, cb) => {
    cb(null, outputFor(args ?? []), '');
  });
}

/**
 * `lsusb` prints `lsusbOutput`; `lsusb -t` prints `treeOutput`, or fails when
 * it is an Error.
 */
function wireLsusb(lsusbOutput: string, treeOutput: string | Error) {
  setExecFileImpl((_cmd, args, _opts, cb) => {
    if ((args ?? []).includes('-t')) {
      if (treeOutput instanceof Error) cb(treeOutput, '', '');
      else cb(null, treeOutput, '');
      return;
    }
    cb(null, lsusbOutput, '');
  });
}

// A single Epson V600 (vendor 04b8, product 013a) on bus 1, device 7.
const LSUSB_ONE_DEVICE = `Bus 001 Device 007: ID 04b8:013a EPSON EPSON Scanner
Bus 001 Device 001: ID 1d6b:0002 Linux Foundation 2.0 root hub`;

// Two Epson V600s on bus 1: device 7 and device 12.
const LSUSB_TWO_DEVICES = `Bus 001 Device 007: ID 04b8:013a EPSON EPSON Scanner
Bus 001 Device 012: ID 04b8:013a EPSON EPSON Scanner
Bus 001 Device 001: ID 1d6b:0002 Linux Foundation 2.0 root hub`;

describe('detectEpsonScannersAsync — USB port paths', () => {
  beforeEach(() => {
    mockExecFile.mockReset();
  });

  it('(a) scanner directly on a bus port gets usb_port like "1-3" (regression guard)', async () => {
    const treeOutput = `/:  Bus 001.Port 001: Dev 001, Class=root_hub, Driver=xhci_hcd/1p, 480M
    |__ Port 003: Dev 007, If 0, Class=Vendor Specific Class, Driver=usbfs, 480M`;

    wireLsusb(LSUSB_ONE_DEVICE, treeOutput);

    const result = await detectEpsonScannersAsync();

    expect(result.success).toBe(true);
    expect(result.count).toBe(1);
    expect(result.scanners[0].usb_port).toBe('1-3');
    expect(result.scanners[0].usb_bus).toBe(1);
    expect(result.scanners[0].usb_device).toBe(7);
  });

  it('(b) scanner behind a hub gets a hierarchical usb_port like "1-2.3" (new behavior)', async () => {
    // Hub is Dev 002 at depth 1 (port 2), scanner Dev 007 is nested at
    // depth 2 (port 3) beneath the hub — matches the file's own docstring
    // example indentation pattern (4 spaces per depth level).
    const treeOutput = `/:  Bus 001.Port 001: Dev 001, Class=root_hub, Driver=xhci_hcd/1p, 480M
    |__ Port 002: Dev 002, If 0, Class=Hub, Driver=hub/4p, 480M
        |__ Port 003: Dev 007, If 0, Class=Vendor Specific Class, Driver=usbfs, 480M`;

    wireLsusb(LSUSB_ONE_DEVICE, treeOutput);

    const result = await detectEpsonScannersAsync();

    expect(result.success).toBe(true);
    expect(result.count).toBe(1);
    expect(result.scanners[0].usb_port).toBe('1-2.3');
  });

  it('(c) two scanners with the same raw port number but different hub parents get distinct usb_port values', async () => {
    // Dev 007 is directly on bus port 3 (no hub).
    // Dev 012 is on port 3 of a hub (Dev 002) plugged into bus port 5.
    // Both have raw port number "3" but must be disambiguated by hub
    // parentage — this is the actual bug the fix addresses: before the
    // fix, both would flatten to usb_port "1-3" and collide.
    const treeOutput = `/:  Bus 001.Port 001: Dev 001, Class=root_hub, Driver=xhci_hcd/1p, 480M
    |__ Port 003: Dev 007, If 0, Class=Vendor Specific Class, Driver=usbfs, 480M
    |__ Port 005: Dev 002, If 0, Class=Hub, Driver=hub/4p, 480M
        |__ Port 003: Dev 012, If 0, Class=Vendor Specific Class, Driver=usbfs, 480M`;

    wireLsusb(LSUSB_TWO_DEVICES, treeOutput);

    const result = await detectEpsonScannersAsync();

    expect(result.success).toBe(true);
    expect(result.count).toBe(2);

    const byDevice = new Map(result.scanners.map((s) => [s.usb_device, s]));
    expect(byDevice.get(7)?.usb_port).toBe('1-3');
    expect(byDevice.get(12)?.usb_port).toBe('1-5.3');
    expect(byDevice.get(7)?.usb_port).not.toBe(byDevice.get(12)?.usb_port);
  });
});

/**
 * The dedupe block already executes in all three tests above, so "it has
 * zero coverage" would be wrong — but two of its branches are never
 * exercised: the port-less early push and the device-number comparison.
 * Both matter now that `scanner-usb-refresh`'s matcher does a linear scan
 * over this function's output, because the block *reorders* results.
 */
describe('detectEpsonScannersAsync — port deduplication', () => {
  beforeEach(() => {
    mockExecFile.mockReset();
  });

  it('keeps the highest device number when one port reports two enumerations', async () => {
    // USB re-enumeration leaves a ghost: the same physical port appears
    // under both the old and the new device number. The newer one wins.
    const treeOutput = `/:  Bus 001.Port 001: Dev 001, Class=root_hub, Driver=xhci_hcd/1p, 480M
    |__ Port 003: Dev 007, If 0, Class=Vendor Specific Class, Driver=usbfs, 480M
    |__ Port 003: Dev 012, If 0, Class=Vendor Specific Class, Driver=usbfs, 480M`;

    wireLsusb(LSUSB_TWO_DEVICES, treeOutput);

    const result = await detectEpsonScannersAsync();

    // Pin the surviving ENTRY, not an array index — the block pushes
    // port-less entries first and then `byPort.values()`, so index-based
    // assertions would silently pass on a reordering bug.
    expect(result.scanners).toHaveLength(1);
    expect(result.scanners[0].usb_device).toBe(12);
    expect(result.scanners[0].usb_port).toBe('1-3');
  });

  it('includes port-less entries as-is rather than deduplicating them', async () => {
    // `lsusb -t` failing leaves usb_port '' for every device. Those cannot
    // be deduplicated by port, so they must survive individually — merging
    // them would silently drop a real scanner.
    wireLsusb(LSUSB_TWO_DEVICES, new Error('lsusb -t failed'));

    const result = await detectEpsonScannersAsync();

    expect(result.scanners).toHaveLength(2);
    expect(
      result.scanners.map((s) => s.usb_device).sort((a, b) => a - b)
    ).toEqual([7, 12]);
    expect(result.scanners.every((s) => s.usb_port === '')).toBe(true);
  });
});

/**
 * The async shell. A synchronous `lsusb` would block the main-process event
 * loop for up to ~10s: the app stops answering (#509), and during an active
 * session it delays `scanInterval` and can push a healthy scanner's row past
 * SCAN_ROW_TIMEOUT_MS, the entry condition for #371's permanent false
 * MISSING.
 */
describe('detectEpsonScannersAsync', () => {
  beforeEach(() => {
    mockExecFileSync.mockReset();
    mockExecFile.mockReset();
  });

  function outputFor(args: string[]) {
    return args.includes('-t')
      ? `/:  Bus 001.Port 001: Dev 001, Class=root_hub, Driver=xhci_hcd/1p, 480M
    |__ Port 002: Dev 002, If 0, Class=Hub, Driver=hub/4p, 480M
        |__ Port 003: Dev 007, If 0, Class=Vendor Specific Class, Driver=usbfs, 480M`
      : LSUSB_ONE_DEVICE;
  }

  it('detects a hub-attached scanner with its hierarchical port', async () => {
    wireAsyncExecFile(outputFor);

    const result = await detectEpsonScannersAsync();

    expect(result.success).toBe(true);
    expect(result.count).toBe(1);
    expect(result.scanners[0].usb_port).toBe('1-2.3');
    expect(result.scanners[0].usb_bus).toBe(1);
    expect(result.scanners[0].usb_device).toBe(7);
  });

  it('is the only detection: the module exports no synchronous variant', () => {
    // A blocking `detectEpsonScanners()` froze the whole app while the
    // Capture Scan page loaded (#509). Keeping only the async shell means it
    // can't be called again by accident.
    expect('detectEpsonScanners' in lsusbDetection).toBe(false);
  });

  it('never runs lsusb synchronously', async () => {
    wireAsyncExecFile(outputFor);

    await detectEpsonScannersAsync();

    expect(mockExecFileSync).not.toHaveBeenCalled();
  });

  it('reports lsusb being unavailable without throwing', async () => {
    setExecFileImpl((_cmd, _args, _opts, cb) => {
      cb(new Error('spawn lsusb ENOENT'), '', '');
    });

    const result = await detectEpsonScannersAsync();

    expect(result.success).toBe(false);
    expect(result.scanners).toEqual([]);
    expect(result.error).toBeDefined();
  });

  it('does not block the event loop while detection is outstanding', async () => {
    let detectionSettled = false;
    setExecFileImpl((_cmd, args, _opts, cb) => {
      setTimeout(() => {
        detectionSettled = true;
        cb(null, outputFor(args ?? []), '');
      }, 5);
    });

    let ranWhileOutstanding = false;
    const pending = detectEpsonScannersAsync();
    setImmediate(() => {
      ranWhileOutstanding = !detectionSettled;
    });

    await pending;

    expect(ranWhileOutstanding).toBe(true);
  });
});
