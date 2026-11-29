// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// headless Chromium under seatbelt() (#1695).
//
// In a fresh temp git repo, it creates a seatbelt() sandbox with
// createSandbox(), installs Playwright's Chromium headless shell into the
// sandbox's worktree (on the host, so the sandbox can read it), checks that
// it renders a page outside the sandbox, then runs it inside:
//
//   chrome-headless-shell --no-sandbox --user-data-dir=$TMPDIR/u --dump-dom "data:text/html,<h1>hi</h1>"
//
// Exits 0 only if that prints the page's DOM in the sandbox; prints
// Chromium's output otherwise. Needs no agent and no token.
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
await writeFile(path.join(repo, ".gitignore"), "browsers/\n");
await hostOk("git", ["add", "README.md", ".gitignore"], { cwd: repo });
await hostOk("git", ["commit", "-q", "-m", "initial"], { cwd: repo });

let sandbox: Sandbox;
try {
  sandbox = await createSandbox({
    branch: "live-check",
    sandbox: seatbelt(),
    cwd: repo,
  });
} catch (error) {
  console.error("createSandbox() failed:");
  console.error(error);
  process.exit(1);
}

// The browser must sit inside a readable root: the worktree.
const browsers = path.join(sandbox.worktreePath, "browsers");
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

// The check: inside seatbelt(), killed after a timeout in case it hangs.
const command =
  `perl -e 'alarm shift; exec @ARGV' ${TIMEOUT_SECONDS} ${quote(executable)} ` +
  `--no-sandbox --user-data-dir="$TMPDIR/u" --dump-dom ${quote(PAGE)}`;
const inside = await sandbox.exec(command);
console.log(`Sandboxed run: exit ${inside.exitCode}`);
console.log(`  stdout: ${inside.stdout.trim()}`);
console.log(`  stderr (tail):\n${tail(inside.stderr)}`);

await sandbox.close();

if (inside.exitCode !== 0 || !inside.stdout.includes(EXPECTED)) {
  console.error(
    "FAIL: headless Chromium didn't render the page under seatbelt()",
  );
  process.exit(1);
}
console.log("OK: headless Chromium renders a page under seatbelt()");
