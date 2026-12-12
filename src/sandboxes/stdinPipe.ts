/** @internal Writing a spawned command's stdin without crashing the host. */

import type { Writable } from "node:stream";

/**
 * What a write fails with once the command has closed its stdin, usually by
 * exiting: EPIPE, EOF on Windows, or ECONNRESET from a Unix socket closed with
 * data unread.
 */
const READER_GONE: ReadonlySet<unknown> = new Set([
  "EPIPE",
  "EOF",
  "ECONNRESET",
]);

/**
 * Writes `text` to a command's stdin and closes it. A pipe error is an event
 * on the pipe, not the process, and unhandled it ends the whole host process.
 *
 * A command may exit without reading all its stdin, so a pipe it has closed
 * is ignored: its exit code and output still say how it went. Any other error
 * goes to `onUndelivered`, as the command may have run on part of its input.
 */
export const endStdin = (
  stdin: Writable,
  text: string,
  onUndelivered: (error: Error) => void,
): void => {
  stdin.on("error", (error: NodeJS.ErrnoException) => {
    if (!READER_GONE.has(error.code)) {
      onUndelivered(
        new Error(`couldn't write the command's stdin: ${error.message}`),
      );
    }
  });
  stdin.end(text);
};
