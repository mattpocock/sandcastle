// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// a real claudeCode() session under seatbelt(), through the public run() API.
// In a fresh temp git repo, it asks the agent to create one file and commit
// it. Exits 0 only if the run succeeds and that commit is on the branch;
// prints the error otherwise.
//
// Needs `npm run build` first (the package resolves to dist/ by its own
// name), `claude` on the PATH, and CLAUDE_CODE_OAUTH_TOKEN in the env.
// Not part of `npm test`: it spends real agent tokens.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { claudeCode, run } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";

const MODEL = "claude-haiku-5-5";
const FILE = "hello.txt";

const token = process.env["CLAUDE_CODE_OAUTH_TOKEN"];
if (token === undefined || token === "") {
  console.error("CLAUDE_CODE_OAUTH_TOKEN isn't set");
  process.exit(1);
}

const repo = await mkdtemp(path.join(tmpdir(), "sandcastle-live-"));
const git = async (...args: string[]): Promise<string> => {
  const child = spawn("git", args, {
    cwd: repo,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let stdout = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
  });
  await once(child, "close");
  if (child.exitCode !== 0) {
    throw new Error(
      `git ${args.join(" ")} exited with ${String(child.exitCode)}`,
    );
  }
  return stdout.trim();
};
await git("init", "-q", "-b", "main");
await git("config", "user.name", "Sandcastle Live Check");
await git("config", "user.email", "live-check@example.com");
await writeFile(path.join(repo, "README.md"), "# Live check\n");
await git("add", "README.md");
await git("commit", "-q", "-m", "initial");
const before = await git("rev-parse", "HEAD");

const logFile = path.join(repo, "..", `${path.basename(repo)}.log`);
const printLog = async (): Promise<void> => {
  const log = await readFile(logFile, "utf8").catch(() => undefined);
  if (log !== undefined) {
    console.error(`--- run log (${logFile}) ---`);
    console.error(log);
  }
};

try {
  const result = await run({
    agent: claudeCode(MODEL, { env: { CLAUDE_CODE_OAUTH_TOKEN: token } }),
    sandbox: seatbelt(),
    cwd: repo,
    branchStrategy: { type: "head" },
    logging: { type: "file", path: logFile },
    prompt:
      `Create a file named ${FILE} in the current directory containing the single line "hello from seatbelt". ` +
      `Then commit it with git (git add ${FILE} && git commit -m "add ${FILE}"). Do nothing else.`,
  });
  console.log(
    `run() finished on ${result.branch} with ${result.commits.length} commit(s)`,
  );
} catch (error) {
  console.error("run() failed:");
  console.error(error);
  await printLog();
  process.exit(1);
}

const files = await git("diff", "--name-only", before, "HEAD");
if (!files.split("\n").includes(FILE)) {
  console.error(`No commit adds ${FILE}. Commits since the start:`);
  console.error((await git("log", "--oneline", `${before}..HEAD`)) || "(none)");
  await printLog();
  process.exit(1);
}
console.log(`OK: ${await git("log", "-1", "--oneline")} adds ${FILE}`);
