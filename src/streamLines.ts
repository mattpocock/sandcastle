/**
 * Reading a command's stdout line by line, by JSONL's rule: a line ends only
 * at "\n", and one "\r" before it is dropped. Node's readline also ends lines
 * at a lone "\r", and from Node 24 on at U+2028 and U+2029, which JSON allows
 * unescaped inside a string, so it cut agent stream frames in two (#1608).
 */

import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

const dropCarriageReturn = (line: string): string =>
  line.endsWith("\r") ? line.slice(0, -1) : line;

/**
 * Calls `onLine` with each line of `stream` as it arrives, and with a last
 * line that has no trailing newline once the stream ends. Bytes are decoded
 * as a UTF-8 stream, so a character split across two chunks stays whole; a
 * stream already decoded with `setEncoding` passes its text through as is.
 */
export const forEachLine = (
  stream: Readable,
  onLine: (line: string) => void,
): void => {
  const decoder = new StringDecoder("utf8");
  let partial = "";
  const take = (text: string): void => {
    const lines = (partial + text).split("\n");
    partial = lines.pop() ?? "";
    for (const line of lines) {
      onLine(dropCarriageReturn(line));
    }
  };
  stream.on("data", (chunk: Buffer | string) => {
    take(typeof chunk === "string" ? chunk : decoder.write(chunk));
  });
  stream.on("end", () => {
    take(decoder.end());
    if (partial !== "") {
      const last = partial;
      partial = "";
      onLine(dropCarriageReturn(last));
    }
  });
};
