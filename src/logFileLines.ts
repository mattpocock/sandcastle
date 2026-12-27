import {
  appendFileSync,
  closeSync,
  fstatSync,
  openSync,
  readSync,
} from "node:fs";

/**
 * Whether the file's last byte is something other than a newline. The log file
 * has two writers: FileDisplay streams agent prose as chunks with no trailing
 * newline, and the verbose sink appends raw lines. Reading the file's actual
 * tail lets each writer start a line on a fresh line without sharing state
 * with the other. A missing or empty file counts as "not mid-line".
 */
const fileEndsMidLine = (filePath: string): boolean => {
  let fd: number | undefined;
  try {
    fd = openSync(filePath, "r");
    const { size } = fstatSync(fd);
    if (size === 0) {
      return false;
    }
    const lastByte = Buffer.alloc(1);
    readSync(fd, lastByte, 0, 1, size - 1);
    return lastByte[0] !== 0x0a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
    }
  }
};

/**
 * Prefixes each line that `text` starts with `stamp` and a space. A line
 * starts after every newline that has text after it, and at the very start
 * when `atLineStart`. A trailing newline starts no line yet, so a line
 * streamed in several chunks is stamped once, when its first chunk is written.
 *
 * @internal
 */
export const stampLines = (
  text: string,
  atLineStart: boolean,
  stamp: string,
): string => {
  const segments = text.split("\n");
  const last = segments.length - 1;
  return segments
    .map((segment, i) => {
      const startsLine = i > 0 || atLineStart;
      const isOpenTail = i === last && segment.length === 0;
      return startsLine && !isOpenTail ? `${stamp} ${segment}` : segment;
    })
    .join("\n");
};

/** How {@link appendToRunLog} writes. */
export interface RunLogAppend {
  /** A line of its own (first ending any line left open), or a raw chunk. */
  readonly whole: boolean;
  /** Starts each line the write begins with this timestamp, when set. */
  readonly stamp?: string | undefined;
}

/**
 * Appends `text` to the run log at `filePath`, reading the file's tail to know
 * whether it is mid-line. The read and the write are both synchronous, so no
 * other writer lands in between. I/O errors are swallowed: logging must not
 * kill the run.
 *
 * @internal
 */
export const appendToRunLog = (
  filePath: string,
  text: string,
  { whole, stamp }: RunLogAppend,
): void => {
  if (!whole && text.length === 0) {
    return;
  }
  try {
    const midLine = fileEndsMidLine(filePath);
    const body = whole ? `${text}\n` : text;
    const atLineStart = whole || !midLine;
    const stamped =
      stamp === undefined ? body : stampLines(body, atLineStart, stamp);
    const prefix = whole && midLine ? "\n" : "";
    appendFileSync(filePath, `${prefix}${stamped}`);
  } catch {
    // Swallow — log I/O errors must not kill the run.
  }
};
