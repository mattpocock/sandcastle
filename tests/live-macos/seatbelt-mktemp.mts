// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// mktemp inside seatbelt() (#1784). Apple's mktemp ignores TMPDIR and picks
// the host's per-user temp dir, which the profile denies, so seatbelt() puts
// a shim first on the sandbox's PATH.
//
// In a fresh temp git repo, creates a seatbelt() sandbox with createSandbox()
// and runs each form of mktemp below in it. Every form must exit 0. A form
// with no dir and no template must make its file under the sandbox's TMPDIR;
// a relative template, in the worktree. Then `/usr/bin/mktemp` by its full
// path, which skips the shim, is recorded but not asserted.
//
// Exits 0 only if every assertion holds; prints what failed otherwise. Needs
// no agent and no token. Needs `npm run build` first (the package resolves
// to dist/ by its own name).

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";

const hostOk = async (
  command: string,
  args: string[],
  cwd?: string,
): Promise<string> => {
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
  if (child.exitCode !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed:\n${out}`);
  }
  return out.trim();
};

console.log(`sw_vers:\n${await hostOk("sw_vers", [])}`);
console.log(`sandcastle commit: ${await hostOk("git", ["rev-parse", "HEAD"])}`);
console.log(
  `host DARWIN_USER_TEMP_DIR: ${await hostOk("getconf", ["DARWIN_USER_TEMP_DIR"])}`,
);

const repo = await mkdtemp(path.join(tmpdir(), "sandcastle-live-"));
await hostOk("git", ["init", "-q", "-b", "main"], repo);
await hostOk("git", ["config", "user.name", "Sandcastle Live Check"], repo);
await hostOk("git", ["config", "user.email", "live-check@example.com"], repo);
await writeFile(path.join(repo, "README.md"), "# Live check\n");
await hostOk("git", ["add", "README.md"], repo);
await hostOk("git", ["commit", "-q", "-m", "initial"], repo);

const sandbox = await createSandbox({
  branch: "live-check",
  sandbox: seatbelt(),
  cwd: repo,
});

/** Where a form must put its file: under TMPDIR, or in the worktree. */
type Lands = "tmpdir" | "worktree";

const FORMS: readonly (readonly [string, Lands])[] = [
  ["mktemp", "tmpdir"],
  ["mktemp -d", "tmpdir"],
  ["mktemp -t foo", "tmpdir"],
  ["mktemp -q -t foo", "tmpdir"],
  ["mktemp -dt foo", "tmpdir"],
  ['mktemp -p "$TMPDIR"', "tmpdir"],
  ['mktemp -p "$TMPDIR" -t foo', "tmpdir"],
  ["mktemp rel.XXXXXX", "worktree"],
  ['mktemp "$TMPDIR/abs.XXXXXX"', "tmpdir"],
];

const failures: string[] = [];
try {
  const env = await sandbox.exec(
    String.raw`printf "%s\n%s" "$TMPDIR" "$(command -v mktemp)"`,
  );
  const [sandboxTmp = "", mktemp = ""] = env.stdout.split("\n");
  console.log(`sandbox TMPDIR: ${sandboxTmp}`);
  console.log(`sandbox mktemp: ${mktemp}`);
  if (mktemp === "/usr/bin/mktemp" || mktemp === "") {
    failures.push(
      `mktemp on the sandbox PATH is ${JSON.stringify(mktemp)}, not the shim`,
    );
  }

  // Each form in its own exec, all at once; reported in order.
  const results = await Promise.all(
    FORMS.map(async ([form]) => sandbox.exec(form)),
  );
  for (const [i, [form, lands]] of FORMS.entries()) {
    const r = results[i];
    if (r === undefined) {
      continue;
    }
    const made = r.stdout.trim();
    console.log(`--- ${form}`);
    console.log(`  exit:   ${String(r.exitCode)}`);
    console.log(`  stdout: ${made}`);
    console.log(`  stderr: ${r.stderr.trim()}`);
    if (r.exitCode !== 0) {
      failures.push(
        `\`${form}\` exited ${String(r.exitCode)}: ${r.stderr.trim()}`,
      );
      continue;
    }
    const where = lands === "tmpdir" ? sandboxTmp : sandbox.worktreePath;
    const full = path.resolve(sandbox.worktreePath, made);
    if (!full.startsWith(`${where}/`)) {
      failures.push(`\`${form}\` made ${full}, not under ${where}`);
    }
  }

  // Recorded, not asserted: the docs say this bypasses the shim.
  const direct = await sandbox.exec("/usr/bin/mktemp");
  console.log("--- /usr/bin/mktemp (bypasses the shim; recorded only)");
  console.log(`  exit:   ${String(direct.exitCode)}`);
  console.log(`  stderr: ${direct.stderr.trim()}`);
} finally {
  await sandbox.close();
}

if (failures.length > 0) {
  console.error("\nFAILED:");
  for (const f of failures) console.error(`- ${f}`);
  process.exit(1);
}
console.log("\nAll mktemp forms passed.");
