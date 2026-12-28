// Stub agent CLIs for v1 sessions that print an agent's real stream format.
// Every agent's bin (`claude`, `codex`, `agent`, `opencode`, `copilot`, `pi`)
// runs one Node script, installed the way npm installs an agent CLI: a `.cmd`
// shim on Windows, a bin script elsewhere. In the session's working directory
// it appends its argv to `argv.jsonl`, prints `stream.txt` byte for byte (so
// a test chooses every line ending), prints `stderr.txt` to stderr, and exits
// with `STUB_EXIT` (default 0). It never reads stdin: claudeCode keeps stdin
// open for send(), and the others don't need it read.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import type { Sandbox } from "@ai-hero/sandcastle/v1";
import { createSandbox } from "@ai-hero/sandcastle/v1";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";

const isWindows = process.platform === "win32";

const STUB = `
const fs = require("node:fs");
fs.appendFileSync("argv.jsonl", JSON.stringify(process.argv.slice(2)) + "\\n");
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file) : "");
process.stderr.write(read("stderr.txt"));
process.stdout.write(read("stream.txt"), () => {
  process.exit(Number(process.env.STUB_EXIT ?? "0"));
});
`;

const BINS = ["claude", "codex", "agent", "opencode", "copilot", "pi"];

const installStubs = async (dir: string): Promise<void> => {
  await writeFile(path.join(dir, "stub.js"), STUB);
  await Promise.all(
    BINS.map(async (bin) =>
      isWindows
        ? writeFile(
            path.join(dir, `${bin}.cmd`),
            `@ECHO off\r\nnode "%~dp0\\stub.js" %*\r\n`,
          )
        : writeFile(path.join(dir, bin), `#!/usr/bin/env node\n${STUB}`, {
            mode: 0o755,
          }),
    ),
  );
};

/** Lines of JSON, each ended with "\n", as an agent's stream prints them. */
export const jsonl = (...events: readonly unknown[]): string =>
  events.map((event) => `${JSON.stringify(event)}\n`).join("");

const ARGV = z.array(z.array(z.string()));

/** A host() sandbox whose agent CLIs are the stub. */
export interface StubSandbox {
  readonly sandbox: Sandbox;
  /** What the next agent prints on stdout, exactly as given. */
  readonly stream: (text: string) => Promise<void>;
  /** What the next agent prints on stderr. */
  readonly stderr: (text: string) => Promise<void>;
  /** The argv of every agent the sandbox's sessions ran, in order. */
  readonly argv: () => Promise<readonly (readonly string[])[]>;
}

/** Folders for a file's stub sandboxes; `cleanup()` closes and removes them all. */
export const stubWorld = async (): Promise<{
  readonly open: () => Promise<StubSandbox>;
  readonly cleanup: () => Promise<void>;
}> => {
  const rootDir = await mkdtemp(path.join(tmpdir(), "s-"));
  const bin = await mkdtemp(path.join(tmpdir(), "b-"));
  await installStubs(bin);
  const opened: Sandbox[] = [];
  return {
    open: async () => {
      const sandbox = await createSandbox({
        provider: host({ create: { rootDir } }),
        env: { PATH: `${bin}${path.delimiter}${process.env["PATH"] ?? ""}` },
      });
      opened.push(sandbox);
      const at = (file: string): string =>
        path.join(sandbox.workingDirectory, file);
      return {
        sandbox,
        stream: async (text) => writeFile(at("stream.txt"), text),
        stderr: async (text) => writeFile(at("stderr.txt"), text),
        argv: async () => {
          const written = await readFile(at("argv.jsonl"), "utf8");
          return ARGV.parse(
            written
              .trim()
              .split("\n")
              .map((line): unknown => JSON.parse(line)),
          );
        },
      };
    },
    cleanup: async () => {
      await Promise.all(opened.splice(0).map(async (made) => made.close()));
      await rm(rootDir, { recursive: true, force: true, maxRetries: 20 });
      await rm(bin, { recursive: true, force: true });
    },
  };
};
