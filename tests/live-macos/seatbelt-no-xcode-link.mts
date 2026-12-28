// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// seatbelt() on a Mac with no /var/db/xcode_select_link (#1689).
//
// It deletes the link (with sudo, and only on a GitHub Actions macOS runner),
// puts /usr/bin first on the PATH so `git` is the xcrun shim, as on a stock
// Mac, then creates a seatbelt() sandbox and runs `git --version` in it
// twice: both must exit 0, and the second must print nothing on stderr (the
// `xcrun_db` cache warning makes agents give up).
//
// Exits 0 only if both hold; prints what failed otherwise.
//
// Needs `npm run build` first (the package resolves to dist/ by its own
// name). Not part of `npm test`: it changes the machine.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { access } from "node:fs/promises";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";

const LINK = "/var/db/xcode_select_link";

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

const failures: string[] = [];

try {
  await using sandbox = await createSandbox({
    provider: seatbelt(),
    timeLimitMinutes: 5,
  });
  const runs = [
    await sandbox.exec({ command: "git --version", allowFailure: true }),
    await sandbox.exec({ command: "git --version", allowFailure: true }),
  ];
  for (const [i, r] of runs.entries()) {
    console.log(
      `git --version (call ${String(i + 1)}) exited ${r.exitCode}` +
        `\n   stdout: ${JSON.stringify(r.stdout)}` +
        `\n   stderr: ${JSON.stringify(r.stderr)}`,
    );
  }
  if (runs.some((r) => r.exitCode !== 0)) {
    failures.push("git --version failed");
  }
  if (runs[1]?.stderr !== "") {
    failures.push("git printed on stderr with xcrun's cache warm");
  }
} catch (error) {
  console.error("seatbelt() failed:");
  console.error(error);
  failures.push("seatbelt() threw");
}

if (failures.length > 0) {
  console.error(`FAIL:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log(`OK: seatbelt() works with no ${LINK}`);
