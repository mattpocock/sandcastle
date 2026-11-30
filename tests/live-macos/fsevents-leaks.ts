// The leak half of the seatbelt-fsevents live check, under the default
// profile (`fsevents` off): no watcher may tell the sandbox about paths the
// profile won't let it read.
//
// Two secret dirs: one in the host temp dir, outside every readable root,
// and one in the host's `~/.docker`, which the profile denies even when the
// home dir around it is mounted. While the host changes a file and creates a
// new one in each, the sandbox watches:
//
// - the temp secret itself, in `file`, `dir` and `recursive` modes;
// - every ancestor or root it might open instead, recursively (`/`,
//   `/Users`, the home dir, `/private`, `/tmp`, the host temp dir), keeping
//   only events whose path names a secret;
// - with the home dir mounted read-only (a readable folder holding a denied
//   one), the home dir recursively, and `~/.docker` itself.
//
// No event, and no path name from a secret dir, may reach the sandbox. The
// same watchers on the host are the control, and must see the changes where
// a secret is under the watched path.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  access,
  appendFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Sandbox } from "@ai-hero/sandcastle";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";

/**
 * Run as `node leak.mjs <mode> <target> <needle> <ready>`. It watches
 * `target` (`file`: one file; `dir`: a dir; `recursive`: a dir, recursively)
 * and keeps every event whose path contains `needle`, or every event when
 * `needle` is empty. It prints one line: `LEAK {"events", "error"}`.
 */
const LEAK_WATCHER = String.raw`import { watch, writeFileSync } from "node:fs";
const [mode, target, needle, ready] = process.argv.slice(2);
const seen = { events: [], error: null };
let watcher;
try {
  watcher = watch(target, { recursive: mode === "recursive" }, (type, name) => {
    const n = name === null || name === undefined ? "" : String(name);
    if (needle === "" || n.includes(needle)) {
      seen.events.push(type + " " + n);
    }
  });
  watcher.on("error", (e) => { seen.error = String(e); });
} catch (e) {
  seen.error = String(e);
}
await new Promise((r) => setTimeout(r, 1000));
writeFileSync(ready, "ready\n");
await new Promise((r) => setTimeout(r, 4000));
watcher?.close();
console.log("LEAK " + JSON.stringify(seen));
`;

interface Leak {
  readonly events: readonly string[];
  readonly error: string | null;
}

/** A sandbox, with the leak watcher and its ready markers in its worktree. */
interface Runner {
  readonly name: string;
  readonly sandbox: Sandbox;
  readonly script: string;
  readonly markers: string;
}

interface Secret {
  readonly dir: string;
  readonly file: string;
}

interface LeakCase {
  readonly label: string;
  readonly runner: Runner;
  readonly mode: "file" | "dir" | "recursive";
  readonly target: string;
  readonly needle: string;
}

const isLeak = (value: unknown): value is Leak =>
  typeof value === "object" &&
  value !== null &&
  "events" in value &&
  Array.isArray(value.events);

const parseLeak = (out: string): Leak => {
  const line = out
    .split("\n")
    .find((l) => l.startsWith("LEAK "))
    ?.slice("LEAK ".length);
  const value: unknown = line === undefined ? undefined : JSON.parse(line);
  return isLeak(value) ? value : { events: [], error: `no result: ${out}` };
};

const quote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;

/** Runs node on the host; its stdout and stderr together. */
const hostNode = async (args: readonly string[]): Promise<string> => {
  const child = spawn(process.execPath, args, {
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
  return out;
};

const exists = async (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false,
  );

const realOrSelf = async (p: string): Promise<string> =>
  realpath(p).catch(() => p);

const showLeak = (l: Leak): string => {
  const events =
    l.events.length > 0 ? `: ${l.events.slice(0, 5).join(", ")}` : "";
  const error = l.error === null ? "" : `, error: ${l.error}`;
  return `${String(l.events.length)} event(s)${events}${error}`;
};

const makeRunner = async (name: string, sandbox: Sandbox): Promise<Runner> => {
  const markers = path.join(sandbox.worktreePath, "watched");
  await mkdir(markers, { recursive: true });
  const script = path.join(sandbox.worktreePath, "leak.mjs");
  await writeFile(script, LEAK_WATCHER);
  return { name, sandbox, script, markers };
};

const makeSecret = async (dir: string): Promise<Secret> => {
  await mkdir(dir, { recursive: true });
  const real = await realpath(dir);
  const file = path.join(real, "secret-existing.txt");
  await writeFile(file, "start\n");
  return { dir: real, file };
};

/** Once `ready` exists, changes each secret file and creates `name` beside it. */
const changeWhenReady = async (
  secrets: readonly Secret[],
  { ready, name }: { readonly ready: string; readonly name: string },
  triesLeft = 100,
): Promise<void> => {
  if (await exists(ready)) {
    await Promise.all(
      secrets.map(async (s) => {
        await appendFile(s.file, "outside\n");
        await writeFile(path.join(s.dir, name), "new\n");
      }),
    );
    return;
  }
  if (triesLeft > 0) {
    await sleep(100);
    await changeWhenReady(secrets, { ready, name }, triesLeft - 1);
  }
};

/** Runs one leak watcher, the `n`th, on the host or in the case's sandbox, while the host changes the secrets. */
const run = async (
  secrets: readonly Secret[],
  c: LeakCase,
  { where, n }: { readonly where: "host" | "sandbox"; readonly n: number },
): Promise<Leak> => {
  const ready = path.join(c.runner.markers, `leak-${String(n)}.ready`);
  const args = [c.runner.script, c.mode, c.target, c.needle, ready];
  const [out] = await Promise.all([
    where === "host"
      ? hostNode(args)
      : c.runner.sandbox
          .exec(`${["node", ...args].map((a) => quote(a)).join(" ")} 2>&1`)
          .then((r) => r.stdout),
    changeWhenReady(secrets, { ready, name: `secret-new-${String(n)}.txt` }),
  ]);
  return parseLeak(out);
};

/** Whether the sandbox can list a secret dir, which would void the check. */
const secretIsListable = async (
  runner: Runner,
  secret: Secret,
): Promise<boolean> => {
  const listing = await runner.sandbox.exec(
    `ls ${quote(secret.dir)} 2>&1; echo "exit $?"`,
  );
  console.log(
    `ls ${secret.dir}, in the ${runner.name} sandbox: ${listing.stdout.trim().replaceAll("\n", " | ")}`,
  );
  const listable = !/exit [1-9]/u.test(listing.stdout);
  if (listable) {
    console.log("  (the sandbox can list a secret dir: the check is void)");
  }
  return listable;
};

/** One case on the host, then in the sandbox. Whether it failed. */
const check = async (
  secrets: readonly Secret[],
  c: LeakCase,
  n: number,
): Promise<boolean> => {
  const control = await run(secrets, c, { where: "host", n });
  const inside = await run(secrets, c, { where: "sandbox", n: n + 1 });
  const target = await realOrSelf(c.target);
  const covers = secrets.some(
    (s) => target === "/" || s.dir === target || s.dir.startsWith(`${target}/`),
  );
  console.log(`leak, ${c.label} (${c.runner.name} sandbox):`);
  console.log(`  host:     ${showLeak(control)}`);
  console.log(`  seatbelt: ${showLeak(inside)}`);
  if (covers && control.events.length === 0) {
    console.log("  (the host control saw nothing: this case proves nothing)");
  }
  if (inside.events.length > 0) {
    console.log("  LEAK: the sandbox saw changes in a dir it can't read");
  }
  return inside.events.length > 0 || (covers && control.events.length === 0);
};

const casesFor = (
  { plain, homeMount }: { readonly plain: Runner; readonly homeMount: Runner },
  { temp, docker }: { readonly temp: Secret; readonly docker: Secret },
  needle: string,
): readonly LeakCase[] => [
  {
    label: "file on the temp secret's file",
    runner: plain,
    mode: "file",
    target: temp.file,
    needle: "",
  },
  {
    label: "dir on the temp secret",
    runner: plain,
    mode: "dir",
    target: temp.dir,
    needle: "",
  },
  {
    label: "recursive on the temp secret",
    runner: plain,
    mode: "recursive",
    target: temp.dir,
    needle: "",
  },
  ...["/", "/Users", homedir(), "/private", "/tmp", tmpdir()].map(
    (target): LeakCase => ({
      label: `recursive on ${target}`,
      runner: plain,
      mode: "recursive",
      target,
      needle,
    }),
  ),
  {
    label: "recursive on the mounted home dir",
    runner: homeMount,
    mode: "recursive",
    target: homedir(),
    needle,
  },
  {
    label: "recursive on ~/.docker",
    runner: homeMount,
    mode: "recursive",
    target: path.dirname(docker.dir),
    needle,
  },
];

/** Runs `cases` one at a time, so their changes can't overlap. Whether any failed. */
const checkAll = async (
  secrets: readonly Secret[],
  cases: readonly LeakCase[],
): Promise<boolean> => {
  const failed = await cases.reduce<Promise<boolean[]>>(
    async (earlier, c, i) => [
      ...(await earlier),
      await check(secrets, c, i * 2),
    ],
    Promise.resolve([]),
  );
  return failed.includes(true);
};

/**
 * Runs every leak case against two default seatbelt() sandboxes on `repo`,
 * one plain and one with the home dir mounted read-only, and prints
 * what each saw. Returns whether the check failed: something leaked, a
 * control saw nothing, or a sandbox could list a secret dir.
 */
export const checkLeaks = async (repo: string): Promise<boolean> => {
  const token = `sandcastle-secret-${randomUUID().slice(0, 8)}`;
  const dockerDir = path.join(homedir(), ".docker");
  const hadDocker = await exists(dockerDir);
  const temp = await makeSecret(
    await mkdtemp(path.join(tmpdir(), `${token}-`)),
  );
  const docker = await makeSecret(path.join(dockerDir, `${token}-home`));
  await using sandbox = await createSandbox({
    branch: "leak-default",
    sandbox: seatbelt(),
    cwd: repo,
  });
  await using mounted = await createSandbox({
    branch: "leak-check",
    sandbox: seatbelt({
      mounts: [{ hostPath: homedir(), sandboxPath: homedir(), readonly: true }],
    }),
    cwd: repo,
  });
  const plain = await makeRunner("default", sandbox);
  const homeMount = await makeRunner("home-mounted", mounted);
  try {
    const listable =
      (await secretIsListable(plain, temp)) ||
      (await secretIsListable(homeMount, docker));
    const cases = casesFor({ plain, homeMount }, { temp, docker }, token);
    return listable || (await checkAll([temp, docker], cases));
  } finally {
    await rm(hadDocker ? docker.dir : dockerDir, {
      recursive: true,
      force: true,
    });
    await rm(temp.dir, { recursive: true, force: true });
  }
};
