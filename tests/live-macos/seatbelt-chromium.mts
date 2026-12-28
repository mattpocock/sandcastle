// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// headless Chromium under seatbelt() (#1695), in two modes.
//
// It installs Playwright's Chromium headless shell into a temp dir on the
// host, checks that it renders a page outside the sandbox, then runs it
// inside two seatbelt() sandboxes made with createSandbox(), with the
// browser shown through `create.toolchainPaths`:
//
//   chrome-headless-shell --no-sandbox --user-data-dir=$TMPDIR/u --dump-dom "data:text/html,<h1>hi</h1>"
//
// 1. seatbelt(), the default profile: Chromium must still be blocked, with
//    the `bootstrap_check_in … Permission denied (1100)` failure. That
//    block is the expected result, so it passes.
// 2. seatbelt({ create: { machServices } }) with the Chromium recipe
//    (register `org.chromium.*`, look up
//    `org.chromium.Chromium.MachPortRendezvousServer.*`): it must print the
//    page's DOM.
//
// Exits 0 only if both hold; prints Chromium's output otherwise. Needs no
// agent and no token.
//
// Needs `npm run build` first (the package resolves to dist/ by its own
// name), and network access to download the browser.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";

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

const scratch = await mkdtemp(path.join(tmpdir(), "sandcastle-live-"));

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
  `--user-data-dir=${path.join(scratch, "u")}`,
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
  await using sandbox = await createSandbox({
    provider: seatbelt({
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

const failures: string[] = [];

const MACH_BLOCK =
  /bootstrap_check_in org\.chromium\.\S*MachPortRendezvousServer\S*: Permission denied \(1100\)/u;

// 1. The default profile still blocks it, at Chromium's Mach registration.
const blocked = await runInside("default", undefined);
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
    "with create.machServices, headless Chromium didn't render the page",
  );
} else {
  console.log(
    "OK: headless Chromium renders a page under seatbelt({ create: { machServices } })",
  );
}

if (failures.length > 0) {
  console.error(`FAIL:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
