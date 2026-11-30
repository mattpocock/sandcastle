// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// can a process under seatbelt({ fsevents: true }) watch the worktree for
// changes? Watch mode in test runners, bundlers and dev servers depends on it.
//
// In a fresh temp git repo, it creates a seatbelt({ fsevents: true }) sandbox with
// createSandbox(), writes a small Node watcher into the worktree, and runs it
// in three modes, each first on the host (the control) and then in the
// sandbox:
//
// - `file`: fs.watch on one file (kqueue on macOS);
// - `dir`: fs.watch on the worktree dir (FSEvents on macOS);
// - `recursive`: fs.watch on the worktree dir with `recursive: true`
//   (FSEvents).
//
// Each watcher changes the file itself, then also waits for a change made
// from outside (by this script, on the host). It prints whether it saw each.
//
// Then the leak check (fsevents-leaks.ts), under the default profile
// (`fsevents` off): no watcher may tell the sandbox anything about a dir the
// profile won't let it read.
//
// Exits 0 only if every sandboxed watcher sees both changes, the same as on
// the host, and nothing leaks; prints a table of what each saw otherwise.
// Needs no agent and no token. Needs `npm run build` first (the package resolves to dist/ by its
// own name).

import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, appendFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Sandbox } from "@ai-hero/sandcastle";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import { checkLeaks } from "./fsevents-leaks.js";

const MODES = ["file", "dir", "recursive"] as const;
type Mode = (typeof MODES)[number];

/**
 * The watcher, run as `node watch.mjs <mode> <file> <ready-marker>`. It
 * prints one line: `RESULT {"self", "outside", "error"}`.
 */
const WATCHER = String.raw`import { watch, writeFileSync, appendFileSync } from "node:fs";
import { dirname } from "node:path";
const [mode, file, ready] = process.argv.slice(2);
const seen = { self: false, outside: false, error: null };
let phase = "self";
let watcher;
try {
  const target = mode === "file" ? file : dirname(file);
  watcher = watch(target, { recursive: mode === "recursive" }, () => {
    seen[phase] = true;
  });
  watcher.on("error", (e) => { seen.error = String(e); });
} catch (e) {
  seen.error = String(e);
  console.log("RESULT " + JSON.stringify(seen));
  process.exit(0);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(500);
appendFileSync(file, "self\n");
await wait(2000);
phase = "outside";
writeFileSync(ready, "ready\n");
await wait(4000);
watcher.close();
console.log("RESULT " + JSON.stringify(seen));
`;

interface Seen {
  readonly self: boolean;
  readonly outside: boolean;
  readonly error: string | null;
}

const host = async (
  command: string,
  args: string[],
  cwd?: string,
): Promise<{ out: string; code: number | null }> => {
  const child = spawn(command, args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    out += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    out += chunk;
  });
  await once(child, "close");
  return { out: out.trim(), code: child.exitCode };
};
const hostOk = async (
  command: string,
  args: string[],
  cwd?: string,
): Promise<string> => {
  const r = await host(command, args, cwd);
  if (r.code !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} exited with ${String(r.code)}:\n${r.out}`,
    );
  }
  return r.out;
};
const exists = async (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false,
  );

/** Once the watcher writes its ready marker, changes the file from outside. */
const touchWhenReady = async (
  file: string,
  ready: string,
  triesLeft = 100,
): Promise<void> => {
  if (await exists(ready)) {
    await appendFile(file, "outside\n");
    return;
  }
  if (triesLeft > 0) {
    await sleep(100);
    await touchWhenReady(file, ready, triesLeft - 1);
  }
};

const isSeen = (value: unknown): value is Seen =>
  typeof value === "object" &&
  value !== null &&
  "self" in value &&
  typeof value.self === "boolean" &&
  "outside" in value &&
  typeof value.outside === "boolean";

const parse = (out: string): Seen => {
  const line = out
    .split("\n")
    .find((l) => l.startsWith("RESULT "))
    ?.slice("RESULT ".length);
  const value: unknown = line === undefined ? undefined : JSON.parse(line);
  return isSeen(value)
    ? value
    : { self: false, outside: false, error: `no result: ${out}` };
};

const repo = await mkdtemp(path.join(tmpdir(), "sandcastle-live-"));
await hostOk("git", ["init", "-q", "-b", "main"], repo);
await hostOk("git", ["config", "user.name", "Sandcastle Live Check"], repo);
await hostOk("git", ["config", "user.email", "live-check@example.com"], repo);
await writeFile(path.join(repo, "README.md"), "# Live check\n");
await writeFile(
  path.join(repo, ".gitignore"),
  "watched/\nwatch.mjs\nleak.mjs\n",
);
await hostOk("git", ["add", "README.md", ".gitignore"], repo);
await hostOk("git", ["commit", "-q", "-m", "initial"], repo);

let sandbox: Sandbox;
try {
  sandbox = await createSandbox({
    branch: "live-check",
    sandbox: seatbelt({ fsevents: true }),
    cwd: repo,
  });
} catch (error) {
  console.error("createSandbox() failed:");
  console.error(error);
  process.exit(1);
}

const worktree = sandbox.worktreePath;
const script = path.join(worktree, "watch.mjs");
await writeFile(script, WATCHER);

const quote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;
let n = 0;
/** A fresh watched file in its own dir, so one run's changes can't leak into the next. */
const freshFile = async (): Promise<{ file: string; ready: string }> => {
  n++;
  const dir = path.join(worktree, "watched", String(n));
  await hostOk("mkdir", ["-p", dir]);
  const file = path.join(dir, "watched.txt");
  await writeFile(file, "start\n");
  return { file, ready: path.join(worktree, "watched", `${String(n)}.ready`) };
};

const runOnHost = async (mode: Mode): Promise<Seen> => {
  const { file, ready } = await freshFile();
  const [r] = await Promise.all([
    host(process.execPath, [script, mode, file, ready], worktree),
    touchWhenReady(file, ready),
  ]);
  return parse(r.out);
};
const runInSandbox = async (mode: Mode): Promise<Seen> => {
  const { file, ready } = await freshFile();
  const [r] = await Promise.all([
    sandbox.exec(
      `node ${quote(script)} ${mode} ${quote(file)} ${quote(ready)} 2>&1`,
    ),
    touchWhenReady(file, ready),
  ]);
  return parse(r.stdout);
};

const show = (s: Seen): string => {
  const error = s.error === null ? "" : `, error: ${s.error}`;
  return `self ${s.self ? "seen" : "MISSED"}, outside ${s.outside ? "seen" : "MISSED"}${error}`;
};

/** Runs one mode on the host, then in the sandbox, and prints both. Returns whether the sandbox missed a change. */
const check = async (mode: Mode): Promise<boolean> => {
  const control = await runOnHost(mode);
  const inside = await runInSandbox(mode);
  console.log(`${mode}:`);
  console.log(`  host:     ${show(control)}`);
  console.log(`  seatbelt: ${show(inside)}`);
  if (!control.self || !control.outside) {
    console.log(`  (the host control missed a change too)`);
  }
  return !inside.self || !inside.outside;
};

// One watcher at a time, so their changes can't overlap.
const missed = await MODES.reduce<Promise<boolean[]>>(
  async (earlier, mode) => [...(await earlier), await check(mode)],
  Promise.resolve([]),
);

// One leak case at a time too, after the watchers.
const leaked = await checkLeaks(repo);

const failed = missed.includes(true) || leaked;

await sandbox.close();

if (failed) {
  console.error(
    "FAIL: with seatbelt({ fsevents: true }), fs.watch misses changes in the worktree, or by default sees changes outside what it may read",
  );
  process.exit(1);
}
console.log(
  "OK: with seatbelt({ fsevents: true }), fs.watch sees changes in the worktree, and by default none in a dir it can't read",
);
