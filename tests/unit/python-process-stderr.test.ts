/**
 * PythonProcess: what Python writes to stderr (#530, #461).
 *
 * stderr carries warnings and log text, not command answers: it must not fail a
 * pending command. Real failures still arrive as ERROR: lines on stdout, or as the
 * process exiting, whose message now includes the last stderr lines.
 *
 * @vitest-environment node
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import { spawn } from 'child_process';

function createMockProcess() {
  return {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    stdin: { write: vi.fn() },
    on: vi.fn(),
    kill: vi.fn(),
    killed: false,
    pid: 1234,
  };
}
type MockChild = ReturnType<typeof createMockProcess>;

vi.mock('child_process', () => ({
  spawn: vi.fn(() => createMockProcess()),
}));

import { PythonProcess } from '../../src/main/python-process';

function latestChild(): MockChild {
  const results = vi.mocked(spawn).mock.results;
  return results[results.length - 1].value as MockChild;
}

function exitChild(child: MockChild, code: number | null) {
  const onExit = child.on.mock.calls.find(([event]) => event === 'exit')?.[1];
  (onExit as (code: number | null) => void)(code);
}

const stderr = (child: MockChild, text: string) =>
  child.stderr.emit('data', Buffer.from(text));
const stdout = (child: MockChild, text: string) =>
  child.stdout.emit('data', Buffer.from(text));

describe('PythonProcess: stderr', () => {
  let python: PythonProcess;
  let child: MockChild;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.useFakeTimers();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    python = new PythonProcess('/fake/python', ['--ipc']);
    const started = python.start();
    child = latestChild();
    stdout(child, 'STATUS:IPC handler ready\n');
    await started;
  });

  afterEach(() => {
    python.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('a stderr line while a command is pending does not reject it', async () => {
    const scan = python.sendCommand({ command: 'scanner', action: 'scan' });
    stderr(child, 'UserWarning: something harmless\n');
    stdout(child, 'DATA:{"success":true,"frames_captured":72,"id":1}\n');

    await expect(scan).resolves.toMatchObject({
      success: true,
      frames_captured: 72,
    });
  });

  it("a failed scan resolves with its stdout result and full message, not stderr's ERROR line", async () => {
    const scan = python.sendCommand({ command: 'scanner', action: 'scan' });
    stderr(child, 'ERROR:Scan failed: DAQ execution failed: unplugged\n');
    const error =
      "Scan failed: DAQ execution failed: unplugged The turntable didn't return to its start position. Check it before the next scan.";
    stdout(
      child,
      `DATA:${JSON.stringify({ success: false, frames_captured: 31, error, id: 1 })}\n`
    );

    await expect(scan).resolves.toMatchObject({ success: false, error });
  });

  it('logs each stderr line with [Python], and does not emit it as an error', () => {
    const errors: string[] = [];
    python.on('error', (message: string) => errors.push(message));

    stderr(child, 'first line\nsecond line\n');

    expect(errors).toEqual([]);
    const logged = warn.mock.calls.map((args) => args.join(' '));
    expect(logged).toEqual(['[Python] first line', '[Python] second line']);
  });

  it('joins a stderr line split across chunks before logging it', () => {
    stderr(child, 'half a ');
    expect(warn).not.toHaveBeenCalled();
    stderr(child, 'line\n');

    expect(warn.mock.calls.map((args) => args.join(' '))).toEqual([
      '[Python] half a line',
    ]);
  });

  it('an ERROR: line on stdout with an id still rejects only that command', async () => {
    const first = python.sendCommand({ command: 'first' });
    const second = python.sendCommand({ command: 'second' });
    stdout(child, 'ERROR:{"message":"first failed","id":1}\n');

    await expect(first).rejects.toThrow('first failed');
    stdout(child, 'DATA:{"success":true,"id":2}\n');
    await expect(second).resolves.toMatchObject({ success: true });
  });

  it('an ERROR: line on stdout with no id still rejects every pending command', async () => {
    const first = python.sendCommand({ command: 'first' });
    const second = python.sendCommand({ command: 'second' });
    stdout(child, 'ERROR:{"message":"Streaming error: camera lost"}\n');

    await expect(first).rejects.toThrow('Streaming error: camera lost');
    await expect(second).rejects.toThrow('Streaming error: camera lost');
  });

  it('the process exiting rejects every pending command, with the last stderr lines', async () => {
    const scan = python.sendCommand({ command: 'scanner', action: 'scan' });
    stderr(child, 'Traceback (most recent call last):\n');
    stderr(child, 'CameraError: device lost');
    exitChild(child, 1);

    await expect(scan).rejects.toThrow(
      /Python process exited with code 1.*CameraError: device lost/
    );
  });

  it('keeps only the last few stderr lines, each cut short', async () => {
    const scan = python.sendCommand({ command: 'scanner', action: 'scan' });
    for (let i = 1; i <= 20; i++) stderr(child, `line ${i}\n`);
    stderr(child, `${'x'.repeat(5000)}\n`);
    exitChild(child, 1);

    const message = await scan.then(
      () => '',
      (error: Error) => error.message
    );
    expect(message).toContain('line 20');
    expect(message).not.toContain('line 1 ');
    expect(message).not.toMatch(/line 1$/);
    expect(message.length).toBeLessThan(2000);
  });

  it('forgets the previous process’s stderr lines on start', async () => {
    stderr(child, 'old process warning\n');
    python.stop();

    const restarted = python.start();
    const next = latestChild();
    stdout(next, 'STATUS:IPC handler ready\n');
    await restarted;

    const scan = python.sendCommand({ command: 'scanner', action: 'scan' });
    exitChild(next, 1);
    const message = await scan.then(
      () => '',
      (error: Error) => error.message
    );
    expect(message).toMatch(/exited with code 1/);
    expect(message).not.toContain('old process warning');
  });

  it("waits for Python's last stderr after it exits, so the message says why", async () => {
    Object.assign(child.stderr, { readableEnded: false, destroyed: false });
    const scan = python.sendCommand({ command: 'scanner', action: 'scan' });
    stderr(child, 'Traceback (most recent call last):\n');
    exitChild(child, 1);
    // The last line arrives after 'exit', as Node allows.
    stderr(child, 'CameraError: device lost\n');
    child.stderr.emit('end');

    await expect(scan).rejects.toThrow(
      /exited with code 1.*CameraError: device lost/
    );
  });

  it('fails the waiting commands after a short wait if stderr never ends', async () => {
    Object.assign(child.stderr, { readableEnded: false, destroyed: false });
    const scan = python.sendCommand({ command: 'scanner', action: 'scan' });
    const outcome = scan.then(
      () => 'resolved',
      (error: Error) => error.message
    );
    exitChild(child, 1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(await outcome).toBe('Python process exited with code 1');
  });

  it("ignores an old process's stderr after a restart", async () => {
    const old = child;
    python.stop();
    const restarted = python.start();
    const next = latestChild();
    stdout(next, 'STATUS:IPC handler ready\n');
    await restarted;

    stderr(old, 'OldError: the old process is shutting down\n');
    const scan = python.sendCommand({ command: 'scanner', action: 'scan' });
    exitChild(next, 1);

    const message = await scan.then(
      () => '',
      (error: Error) => error.message
    );
    expect(message).toBe('Python process exited with code 1');
  });
});
