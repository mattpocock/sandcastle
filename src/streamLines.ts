/**
 * Reading a stream line by line, by JSONL's rule: a line ends only at "\n",
 * and one "\r" before it is dropped. Node's readline also ends lines at a
 * lone "\r", and from Node 24 on at U+2028 and U+2029, which JSON allows
 * unescaped inside a string, so it cut JSONL lines in two (#1608).
 */

import { Transform } from "node:stream";
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

const dropCarriageReturn = (line: string): string =>
  line.endsWith("\r") ? line.slice(0, -1) : line;

/**
 * Splits chunks into whole lines. Bytes are decoded as a UTF-8 stream, so a
 * character split across two chunks stays whole; text (from a stream decoded
 * with `setEncoding`) passes through as is.
 */
const lineSplitter = () => {
  const decoder = new StringDecoder("utf8");
  let partial = "";
  const take = (text: string): string[] => {
    const lines = (partial + text).split("\n");
    partial = lines.pop() ?? "";
    return lines.map((line) => dropCarriageReturn(line));
  };
  return {
    push: (chunk: Buffer | string): string[] =>
      take(typeof chunk === "string" ? chunk : decoder.write(chunk)),
    /** The lines left at the stream's end, with a last one that has no "\n". */
    end: (): string[] => {
      const lines = take(decoder.end());
      const last = partial;
      partial = "";
      return last === "" ? lines : [...lines, dropCarriageReturn(last)];
    },
  };
};

/**
 * Calls `onLine` with each line of `stream` as it arrives, and with a last
 * line that has no trailing newline once the stream ends.
 */
export const forEachLine = (
  stream: Readable,
  onLine: (line: string) => void,
): void => {
  const splitter = lineSplitter();
  stream.on("data", (chunk: Buffer | string) => {
    for (const line of splitter.push(chunk)) {
      onLine(line);
    }
  });
  stream.on("end", () => {
    for (const line of splitter.end()) {
      onLine(line);
    }
  });
};

/** Calls `onLine` with the first line of `stream` only, then pauses it. */
export const onFirstLine = (
  stream: Readable,
  onLine: (line: string) => void,
): void => {
  let seen = false;
  forEachLine(stream, (line) => {
    if (!seen) {
      seen = true;
      stream.pause();
      onLine(line);
    }
  });
};

/** `stream`'s lines as an object-mode stream of strings, one per line. */
export const lineStream = (stream: Readable): Readable => {
  const splitter = lineSplitter();
  return stream.pipe(
    new Transform({
      readableObjectMode: true,
      transform(chunk: Buffer | string, _encoding, callback) {
        for (const line of splitter.push(chunk)) {
          this.push(line);
        }
        callback();
      },
      flush(callback) {
        for (const line of splitter.end()) {
          this.push(line);
        }
        callback();
      },
    }),
  );
};
