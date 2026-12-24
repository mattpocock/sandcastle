/**
 * MIME header checks for sync-out patches.
 *
 * `git format-patch` normally emits plain `7bit`, `8bit`, or `binary` text
 * patches. Rejecting non-identity `Content-Transfer-Encoding` and non-text or
 * `multipart/*` `Content-Type` headers before diff parsing ensures `git am`
 * cannot decode symlinks hidden inside encoded or attached payloads.
 */

import { Effect } from "effect";
import type { SyncOutPathError } from "./errors.js";
import { refusal } from "./syncOutRefusal.js";

const IDENTITY_ENCODINGS = new Set(["7bit", "8bit", "binary"]);

const collectHeaderStarts = (lines: readonly string[]): number[] => {
  const starts: number[] = [];
  const firstNonEmpty = lines.findIndex((line) => line !== "");
  if (
    firstNonEmpty !== -1 &&
    lines[firstNonEmpty]?.startsWith("diff --git ") !== true
  ) {
    starts.push(firstNonEmpty);
  }
  for (let i = 1; i < lines.length; i++) {
    if (i !== firstNonEmpty && lines[i]?.startsWith("From ") === true) {
      starts.push(i);
    }
  }
  return starts;
};

const unfoldHeaderBlock = (
  lines: readonly string[],
  start: number,
): string[] => {
  const headers: string[] = [];
  const begin = lines[start]?.startsWith("From ") === true ? start + 1 : start;
  for (let i = begin; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line === "" || line.startsWith("diff --git ")) {
      break;
    }
    if ((line.startsWith(" ") || line.startsWith("\t")) && headers.length > 0) {
      const prev = headers.pop() ?? "";
      headers.push(`${prev} ${line.trimStart()}`);
    } else {
      headers.push(line);
    }
  }
  return headers;
};

const checkHeaderLine = (header: string): string | undefined => {
  const match = /^(?<name>[A-Za-z0-9-]+)[ \t]*:(?<value>.*)$/u.exec(header);
  if (match === null) {
    return undefined;
  }
  const name = (match.groups?.["name"] ?? "").toLowerCase();
  const value = (match.groups?.["value"] ?? "").trim().toLowerCase();
  if (name === "content-transfer-encoding" && !IDENTITY_ENCODINGS.has(value)) {
    return `unsupported Content-Transfer-Encoding: ${value}`;
  }
  if (name === "content-type") {
    const mediaType = value.split(";", 1)[0]?.trim() ?? "";
    if (mediaType.startsWith("multipart/") || !mediaType.startsWith("text/")) {
      return `unsupported Content-Type: ${mediaType}`;
    }
  }
  return undefined;
};

/** Returns a refusal reason if any message header in `patch` uses disallowed MIME encoding or type. */
export const findDisallowedMimeHeader = (patch: string): string | undefined => {
  const lines = patch
    .replace(/^\uFEFF/u, "")
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .split("\n");
  for (const start of collectHeaderStarts(lines)) {
    for (const header of unfoldHeaderBlock(lines, start)) {
      const reason = checkHeaderLine(header);
      if (reason !== undefined) {
        return reason;
      }
    }
  }
  return undefined;
};

/** Fails with `SyncOutPathError` if `patch` carries a disallowed MIME header. */
export const checkPatchMime = (
  patch: string,
  label: string,
): Effect.Effect<void, SyncOutPathError> => {
  const reason = findDisallowedMimeHeader(patch);
  return reason === undefined
    ? Effect.void
    : Effect.fail(refusal(label, reason));
};
