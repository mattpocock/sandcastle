// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// seatbelt() on a Mac with no /var/db/xcode_select_link (#1689).
//
// It deletes the link (with sudo, and only on a GitHub Actions macOS runner),
// puts /usr/bin first on the PATH so `git` is the xcrun shim, as on a stock
// Mac, then, in a fresh temp git repo:
//
// 1. creates a seatbelt() sandbox with createSandbox();
// 2. runs `git status --short` in it twice, which must exit 0 with nothing
//    about xcrun on stderr (the `xcrun_db` cache warning makes agents give
//    up), and print nothing at all the second time;
// 3. asks a real claudeCode() agent to run the same command and emit a
//    completion signal (the run's setup runs git first);
// 4. with the issue's workaround (DEVELOPER_DIR at the Command Line Tools),
//    runs `git status --short` again, which must not print the `xcrun_db`
//    cache warning;
// 5. creates a v1 seatbelt() sandbox, and runs `git --version` in it twice:
//    both must exit 0, and the second must print nothing on stderr.
//
// Exits 0 only if all five succeed; prints what failed otherwise.
//
// Needs `npm run build` first (the package resolves to dist/ by its own
// name), `claude` on the PATH, and CLAUDE_CODE_OAUTH_TOKEN in the env.
// Not part of `npm test`: it changes the machine and spends agent tokens.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Sandbox } from "@ai-hero/sandcastle";
import { claudeCode, createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import { createSandbox as createV1Sandbox } from "@ai-hero/sandcastle/v1";
import { seatbelt as seatbeltV1 } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";

const MODEL = "claude-haiku-5-5";
const LINK = "/var/db/xcode_select_link";
const SIGNAL = "LIVE_CHECK_DONE";

const token = process.env["CLAUDE_CODE_OAUTH_TOKEN"];
if (token === undefined || token === "") {
  console.error("CLAUDE_CODE_OAUTH_TOKEN isn't set");
  process.exit(1);
}
if (
  process.platform !== "darwin" ||
  process.env["GITHUB_ACTIONS"] !== "true" ||
  process.env["RUNNER_ENVIRONMENT"] !== "github-hosted"
) {
  console.error(
    `This check deletes ${LINK}, so it runs only on a GitHub-hosted macOS runner`,
  );
  process.exit(1);
}

/** Runs a host command, returning its trimmed output and exit code. */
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
      `${command} ${args.join(" ")} exited with ${String(r.code)}: ${r.out}`,
    );
  }
  return r.out;
};
/** Prints a host command's output after a label. */
const show = async (
  label: string,
  command: string,
  args: string[],
): Promise<void> => {
  const r = await host(command, args);
  console.log(`${label}: ${r.out}`);
};

await show("Before", "ls", ["-l", LINK]);
await show("Before: xcode-select -p", "xcode-select", ["-p"]);
await hostOk("sudo", ["rm", "-f", LINK]);
if (
  await access(LINK).then(
    () => true,
    () => false,
  )
) {
  console.error(`${LINK} is still there after sudo rm`);
  process.exit(1);
}
console.log(`Removed ${LINK}`);
await show("After: xcode-select -p", "xcode-select", ["-p"]);

// The runner's PATH may find a Homebrew git first, which needs no developer
// dir. A stock Mac has only /usr/bin/git, the xcrun shim.
process.env["PATH"] = `/usr/bin:${process.env["PATH"] ?? ""}`;
await show("git on the PATH", "sh", ["-c", "command -v git"]);
await show("Host git", "git", ["--version"]);

const repo = await mkdtemp(path.join(tmpdir(), "sandcastle-live-"));
await hostOk("git", ["init", "-q", "-b", "main"], repo);
await hostOk("git", ["config", "user.name", "Sandcastle Live Check"], repo);
await hostOk("git", ["config", "user.email", "live-check@example.com"], repo);
await writeFile(path.join(repo, "README.md"), "# Live check\n");
await hostOk("git", ["add", "README.md"], repo);
await hostOk("git", ["commit", "-q", "-m", "initial"], repo);

const failures: string[] = [];
const XCRUN = /xcrun|xcode/iu;

let sandbox: Sandbox;
try {
  sandbox = await createSandbox({
    branch: "live-check",
    sandbox: seatbelt(),
    cwd: repo,
  });
  console.log("1. createSandbox() succeeded");
} catch (error) {
  console.error("1. createSandbox() failed:");
  console.error(error);
  process.exit(1);
}

// With no lookup cache yet, an Xcode.app's shim runs `xcodebuild -find`,
// which may warn once that it can't watch the filesystem (the profile has
// no FSEvents). xcrun then caches the answer in the sandbox's temp dir, so
// a second call must print nothing at all.
const FSEVENTS_WARNING =
  /^.*xcodebuild.*DVTFilePathFSEvents: Failed to start fs event stream\.$/u;
const unexpected = (stderr: string): string[] =>
  stderr.split("\n").filter((l) => l !== "" && !FSEVENTS_WARNING.test(l));
const gitStatus = async (call: "first" | "second"): Promise<void> => {
  const status = await sandbox.exec("git status --short");
  console.log(
    `2. git status --short in the sandbox (${call} call) exited ${status.exitCode}` +
      `\n   stdout: ${JSON.stringify(status.stdout)}` +
      `\n   stderr: ${JSON.stringify(status.stderr)}`,
  );
  if (status.exitCode !== 0) {
    failures.push(`git status in the sandbox failed (${call} call)`);
  }
  const lines = call === "first" ? unexpected(status.stderr) : [status.stderr];
  if (lines.some((l) => XCRUN.test(l))) {
    failures.push(
      `git status in the sandbox printed an xcrun error on stderr (${call} call)`,
    );
  }
  if (call === "second" && status.stderr !== "") {
    failures.push("git status printed on stderr with xcrun's cache warm");
  }
};
await gitStatus("first");
await gitStatus("second");

const logFile = path.join(repo, "..", `${path.basename(repo)}.log`);
const rawLines: string[] = [];
try {
  const result = await sandbox.run({
    agent: claudeCode(MODEL, { env: { CLAUDE_CODE_OAUTH_TOKEN: token } }),
    logging: {
      type: "file",
      path: logFile,
      onAgentStreamEvent: (event) => {
        if (event.type === "raw") rawLines.push(event.line);
      },
    },
    completionSignal: SIGNAL,
    prompt:
      "Run `git status --short` in the current directory with your Bash tool. " +
      `If it exits 0, reply with its output and then the line ${SIGNAL}. ` +
      "If it fails or prints any error, reply with the error and do not print that line.",
  });
  console.log(
    `3. sandbox.run() finished; completion signal: ${result.completionSignal ?? "(none)"}`,
  );
  if (result.completionSignal !== SIGNAL) {
    failures.push("the agent didn't emit the completion signal");
  }
} catch (error) {
  console.error("3. sandbox.run() failed:");
  console.error(error);
  failures.push("sandbox.run() threw");
}
const xcrunLines = rawLines.filter((l) => XCRUN.test(l));
if (xcrunLines.length > 0) {
  console.log("   Agent stream lines that mention xcrun:");
  for (const l of xcrunLines) console.log(`   ${l.slice(0, 600)}`);
  if (xcrunLines.some((l) => /xcrun_db|couldn't create cache file/u.test(l))) {
    failures.push("the agent saw the xcrun_db cache warning");
  }
}

await sandbox.close();

// 4. The issue's workaround: point the shim at the Command Line Tools. Git
// then works, but xcrun may still fail to write its cache (`xcrun_db`) to
// the host's per-user temp dir.
const CLT = "/Library/Developer/CommandLineTools";
const haveClt = await access(`${CLT}/usr/bin/git`).then(
  () => true,
  () => false,
);
if (haveClt) {
  const workaround = await createSandbox({
    branch: "live-check-clt",
    sandbox: seatbelt({ env: { DEVELOPER_DIR: CLT } }),
    cwd: repo,
  });
  const clt = await workaround.exec("git status --short");
  console.log(
    `4. with DEVELOPER_DIR=${CLT}, git status --short exited ${clt.exitCode}` +
      `\n   stderr: ${JSON.stringify(clt.stderr)}`,
  );
  if (clt.exitCode !== 0) {
    failures.push("git status failed even with DEVELOPER_DIR set");
  }
  if (/xcrun_db|couldn't create cache file/u.test(clt.stderr)) {
    failures.push("with DEVELOPER_DIR set, git printed the xcrun_db warning");
  }
  await workaround.close();
} else {
  console.log(`4. skipped: no ${CLT} on this runner`);
}

// 5. v1's seatbelt(), which finds the developer dir the same way.
try {
  await using v1 = await createV1Sandbox({
    provider: seatbeltV1(),
    timeLimitMinutes: 5,
  });
  const runs = [
    await v1.exec({ command: "git --version", allowFailure: true }),
    await v1.exec({ command: "git --version", allowFailure: true }),
  ];
  for (const [i, r] of runs.entries()) {
    console.log(
      `5. v1: git --version (call ${String(i + 1)}) exited ${r.exitCode}` +
        `\n   stdout: ${JSON.stringify(r.stdout)}` +
        `\n   stderr: ${JSON.stringify(r.stderr)}`,
    );
  }
  if (runs.some((r) => r.exitCode !== 0)) {
    failures.push("v1: git --version failed");
  }
  if (runs[1]?.stderr !== "") {
    failures.push("v1: git printed on stderr with xcrun's cache warm");
  }
} catch (error) {
  console.error("5. v1 seatbelt() failed:");
  console.error(error);
  failures.push("v1 seatbelt() threw");
}

if (failures.length > 0) {
  console.error(`FAIL:\n- ${failures.join("\n- ")}`);
  const log = await readFile(logFile, "utf8").catch(() => undefined);
  if (log !== undefined) console.error(`--- run log ---\n${log}`);
  process.exit(1);
}
console.log(`OK: seatbelt() works with no ${LINK}`);
