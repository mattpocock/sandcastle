// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// headless Chromium under seatbelt() (#1695), in two modes.
//
// In a fresh temp git repo, it installs Playwright's Chromium headless shell
// into the repo (on the host, so the sandbox's worktree can read it), checks
// that it renders a page outside the sandbox, then runs it inside two
// seatbelt() sandboxes made with createSandbox():
//
//   chrome-headless-shell --no-sandbox --user-data-dir=$TMPDIR/u --dump-dom "data:text/html,<h1>hi</h1>"
//
// 1. seatbelt(), the default profile: Chromium must still be blocked, with
//    the `bootstrap_check_in … Permission denied (1100)` failure. That
//    block is the expected result, so it passes.
// 2. seatbelt({ machServices }) with the Chromium recipe (register
//    `org.chromium.*`, look up `org.chromium.Chromium.MachPortRendezvousServer.*`):
//    it must print the page's DOM.
// 3. and 4. The same two in v1's seatbelt(), with the browser shown through
//    `create.toolchainPaths` and the recipe as `create.machServices`.
//
// Exits 0 only if all four hold; prints Chromium's output otherwise. Needs no
// agent and no token.
//
// Needs `npm run build` first (the package resolves to dist/ by its own
// name), and network access to download the browser.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Sandbox } from "@ai-hero/sandcastle";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import { createSandbox as createV1Sandbox } from "@ai-hero/sandcastle/v1";
import { seatbelt as seatbeltV1 } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";

const PAGE = "data:text/html,<h1>hi</h1>";
const EXPECTED = "<h1>hi</h1>";
const TIMEOUT_SECONDS = 60;

const quote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;
const host = async (
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<{ stdout: string; stderr: string; code: number | null }> => {
  const child = spawn(command, args, {
    ...options,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 600_000,
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  await once(child, "close");
  return { stdout, stderr, code: child.exitCode };
};
const hostOk = async (
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<string> => {
  const r = await host(command, args, options);
  if (r.code !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} exited with ${String(r.code)}:\n${r.stdout}${r.stderr}`,
    );
  }
  return r.stdout.trim();
};
const tail = (s: string): string => s.trim().split("\n").slice(-40).join("\n");

const repo = await mkdtemp(path.join(tmpdir(), "sandcastle-live-"));
await hostOk("git", ["init", "-q", "-b", "main"], { cwd: repo });
await hostOk("git", ["config", "user.name", "Sandcastle Live Check"], {
  cwd: repo,
});
await hostOk("git", ["config", "user.email", "live-check@example.com"], {
  cwd: repo,
});
await writeFile(path.join(repo, "README.md"), "# Live check\n");
await hostOk("git", ["add", "README.md"], { cwd: repo });
await hostOk("git", ["commit", "-q", "-m", "initial"], { cwd: repo });

// The browser must sit inside a readable root: a read-only mount.
const browsers = await mkdtemp(path.join(tmpdir(), "sandcastle-browsers-"));
console.log(`Installing Chromium headless shell into ${browsers}`);
await hostOk(
  "npx",
  ["-y", "playwright@latest", "install", "--only-shell", "chromium"],
  {
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers },
  },
);
const found = await hostOk("find", [
  browsers,
  "-type",
  "f",
  "-name",
  "chrome-headless-shell",
  "-perm",
  "-u+x",
]);
const executable = found.split("\n").find((p) => p !== "");
if (executable === undefined) {
  console.error(`No chrome-headless-shell under ${browsers}`);
  process.exit(1);
}
console.log(`Browser: ${executable}`);

// Control: the same command on the host, outside the sandbox.
const control = await host(executable, [
  "--no-sandbox",
  `--user-data-dir=${path.join(repo, "..", `${path.basename(repo)}-u`)}`,
  "--dump-dom",
  PAGE,
]);
console.log(`Host run (no seatbelt): exit ${String(control.code)}`);
console.log(`  stdout: ${control.stdout.trim()}`);
if (!control.stdout.includes(EXPECTED)) {
  console.error(
    `The browser doesn't work even outside the sandbox:\n${tail(control.stderr)}`,
  );
  process.exit(1);
}

// Inside seatbelt(), killed after a timeout in case it hangs.
const command =
  `perl -e 'alarm shift; exec @ARGV' ${TIMEOUT_SECONDS} ${quote(executable)} ` +
  `--no-sandbox --user-data-dir="$TMPDIR/u" --dump-dom ${quote(PAGE)}`;
const mounts = [{ hostPath: browsers, sandboxPath: browsers, readonly: true }];
/** The Chromium recipe: it registers org.chromium.*, its children look up the rendezvous server. */
const RECIPE = {
  register: ["org.chromium.*"],
  lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"],
};

/** Runs the browser in a fresh seatbelt() sandbox, printing what it did. */
const runInside = async (
  label: string,
  machServices: typeof RECIPE | undefined,
): Promise<{ exitCode: number; stdout: string; stderr: string }> => {
  let sandbox: Sandbox;
  try {
    sandbox = await createSandbox({
      branch: `live-check-${label}`,
      sandbox: seatbelt({ mounts, machServices }),
      cwd: repo,
    });
  } catch (error) {
    console.error(`${label}: createSandbox() failed:`);
    console.error(error);
    process.exit(1);
  }
  const inside = await sandbox.exec(command);
  console.log(`${label}: exit ${inside.exitCode}`);
  console.log(`  stdout: ${inside.stdout.trim()}`);
  console.log(`  stderr (tail):\n${tail(inside.stderr)}`);
  await sandbox.close();
  return inside;
};

const failures: string[] = [];

// 1. The default profile still blocks it, at Chromium's Mach registration.
const blocked = await runInside("default", undefined);
const MACH_BLOCK =
  /bootstrap_check_in org\.chromium\.\S*MachPortRendezvousServer\S*: Permission denied \(1100\)/u;
if (blocked.stdout.includes(EXPECTED)) {
  failures.push("the default profile let headless Chromium render a page");
} else if (MACH_BLOCK.test(blocked.stderr)) {
  console.log(
    "OK (expected block): the default profile blocks headless Chromium",
  );
} else {
  failures.push(
    "under the default profile, Chromium failed, but not at its Mach registration",
  );
}

// 2. With the option, it renders the page.
const allowed = await runInside("machServices", RECIPE);
if (allowed.exitCode !== 0 || !allowed.stdout.includes(EXPECTED)) {
  failures.push(
    "with the machServices recipe, headless Chromium didn't render the page",
  );
} else {
  console.log(
    "OK: headless Chromium renders a page under seatbelt({ machServices })",
  );
}

/** Runs the browser in a fresh v1 seatbelt() sandbox, printing what it did. */
const runInsideV1 = async (
  label: string,
  machServices: typeof RECIPE | undefined,
): Promise<{ exitCode: number; stdout: string; stderr: string }> => {
  await using sandbox = await createV1Sandbox({
    provider: seatbeltV1({
      create: { toolchainPaths: [browsers], machServices },
    }),
    timeLimitMinutes: 5,
  });
  const inside = await sandbox.exec({ command, allowFailure: true });
  console.log(`${label}: exit ${inside.exitCode}`);
  console.log(`  stdout: ${inside.stdout.trim()}`);
  console.log(`  stderr (tail):\n${tail(inside.stderr)}`);
  return inside;
};

// 3. v1, the default profile: still blocked, at the Mach registration.
const blockedV1 = await runInsideV1("v1 default", undefined);
if (blockedV1.stdout.includes(EXPECTED)) {
  failures.push("v1: the default profile let headless Chromium render a page");
} else if (MACH_BLOCK.test(blockedV1.stderr)) {
  console.log(
    "OK (expected block): v1's default profile blocks headless Chromium",
  );
} else {
  failures.push(
    "v1: under the default profile, Chromium failed, but not at its Mach registration",
  );
}

// 4. v1, with the option: it renders the page.
const allowedV1 = await runInsideV1("v1 machServices", RECIPE);
if (allowedV1.exitCode !== 0 || !allowedV1.stdout.includes(EXPECTED)) {
  failures.push(
    "v1: with create.machServices, headless Chromium didn't render the page",
  );
} else {
  console.log(
    "OK: headless Chromium renders a page under v1's seatbelt({ create: { machServices } })",
  );
}

if (failures.length > 0) {
  console.error(`FAIL:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
