/**
 * What a Python subprocess writes to stderr (#530).
 *
 * stderr carries warnings and log text, never a command's answer, so it must not fail
 * a command. Each line is logged, and the last few are kept, so that when the process
 * exits the message can say why.
 */
import type { Readable } from 'stream';

/** The stderr lines kept for the exit message. */
const STDERR_TAIL_LINES = 5;
/** The most characters kept of each of those lines. */
const STDERR_LINE_MAX_CHARS = 300;
/** The longest wait, after the process exits, for the rest of its stderr. */
const STDERR_DRAIN_MS = 500;

/**
 * Calls `done` once `stream` has ended, or after STDERR_DRAIN_MS. A child's 'exit' can
 * fire before its last stderr arrives, and that is usually the line saying why it
 * stopped. The limit keeps a pipe held open elsewhere from delaying the failure.
 */
export function afterStreamEnds(
  stream: Readable | null | undefined,
  done: () => void
): void {
  if (!stream || stream.readableEnded !== false || stream.destroyed) {
    return done();
  }
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    stream.off('end', finish);
    stream.off('close', finish);
    done();
  };
  const timer = setTimeout(finish, STDERR_DRAIN_MS);
  stream.once('end', finish);
  stream.once('close', finish);
}

export class PythonStderr {
  // Text after the last newline, and the last few complete lines.
  private partial = '';
  private tail: string[] = [];

  /** Logs each complete line in `data`, keeping a line split across chunks for later. */
  add(data: Buffer): void {
    const lines = (this.partial + data.toString()).split(/\r?\n/);
    this.partial = lines.pop() ?? '';
    for (const line of lines) this.keep(line);
  }

  /** "Python process exited with code N", with the last stderr lines if any. */
  exitMessage(code: number | null): string {
    this.keep(this.partial);
    this.partial = '';
    const message = `Python process exited with code ${code}`;
    return this.tail.length ? `${message}: ${this.tail.join(' | ')}` : message;
  }

  /** Forgets everything, for a new process. */
  clear(): void {
    this.partial = '';
    this.tail = [];
  }

  private keep(raw: string): void {
    const line = raw.trim();
    if (!line) return;
    console.warn('[Python]', line);
    this.tail.push(line.slice(0, STDERR_LINE_MAX_CHARS));
    if (this.tail.length > STDERR_TAIL_LINES) this.tail.shift();
  }
}
