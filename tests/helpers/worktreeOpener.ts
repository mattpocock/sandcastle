import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** tsx's loader and the tests' tsconfig, so the child loads Sandcastle from src. */
const TSX_LOADER = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx"),
).href;
const TESTS_TSCONFIG = path.join(import.meta.dirname, "..", "tsconfig.json");
/** A script handed to a subprocess, not an import. */
const OPENER = path.join(import.meta.dirname, "openWorktree.ts");

/** What the child's `createWorktree()` gave: the worktree's path, or the error. */
export type OpenResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly error: string };

const isOpenResult = (value: unknown): value is OpenResult =>
  typeof value === "object" &&
  value !== null &&
  "ok" in value &&
  (value.ok === true
    ? "path" in value && typeof value.path === "string"
    : "error" in value && typeof value.error === "string");

/**
 * Opens `branch`'s worktree on `repo` in a separate Node process
 * (tests/helpers/openWorktree.ts) and resolves with its result once printed.
 * With `exit` the child exits without `close()`; with `hold` it stays alive,
 * holding the worktree, until the caller kills it.
 */
export const openWorktreeInChild = async (
  repo: string,
  branch: string,
  mode: "exit" | "hold",
): Promise<{ readonly child: ChildProcess; readonly result: OpenResult }> => {
  const child = spawn(
    process.execPath,
    ["--import", TSX_LOADER, OPENER, repo, branch, mode],
    {
      env: { ...process.env, TSX_TSCONFIG_PATH: TESTS_TSCONFIG },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    output += chunk;
  });
  // "close", not "exit": it fires once stdout has been read to the end, so
  // a child that prints its result and exits at once is never misread.
  const closed = once(child, "close");
  const result = await new Promise<OpenResult>((resolve, reject) => {
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
      const json = /^RESULT (?<json>.+)$/mu.exec(output)?.groups?.["json"];
      if (json !== undefined) {
        const parsed: unknown = JSON.parse(json);
        if (isOpenResult(parsed)) {
          resolve(parsed);
        }
      }
    });
    void closed.then(() => {
      reject(new Error(`The worktree opener printed no result:\n${output}`));
      return undefined;
    });
  });
  if (mode === "exit") {
    await closed;
  }
  return { child, result };
};
