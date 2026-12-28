import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { reattachSandbox } from "@ai-hero/sandcastle";
import type { FakeSandboxProvider } from "@ai-hero/sandcastle/testing";
import { fakeSandbox } from "@ai-hero/sandcastle/testing";

// The sandbox side of the tests: Sandcastle's fake sandbox (real temp
// directories and processes, no Daytona), a repo to clone, and a stand-in
// `claude` on the sandbox's PATH that plays the agent, with no model.

/** Runs git, and fails when it does. */
const git = async (args: readonly string[]): Promise<void> => {
  const child = spawn("git", args, { stdio: "ignore" });
  await once(child, "exit");
  if (child.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} exited ${String(child.exitCode)}`);
  }
};

/** A stand-in Claude Code CLI: it answers once `goFile` exists. */
const standInClaude = (goFile: string): string =>
  [
    "#!/bin/sh",
    "IFS= read -r _prompt",
    `echo '${JSON.stringify({ type: "system", subtype: "init", session_id: "s-run" })}'`,
    `while [ ! -f '${goFile}' ]; do sleep 0.05; done`,
    `echo '${JSON.stringify({ type: "result", is_error: false, result: "Hello from the run." })}'`,
  ].join("\n");

/** The world one test runs in. */
export interface World {
  readonly dir: string;
  readonly provider: FakeSandboxProvider;
  /** Where the provider keeps its sandboxes, one directory each. */
  readonly sandboxes: string;
  /** The repo the run clones. */
  readonly repo: string;
  /** Lets the stand-in agent answer. */
  readonly go: () => Promise<void>;
  /** The sandbox PATH that finds the stand-in agent first. */
  readonly path: string;
}

/** A git repo with one empty commit. */
const makeRepo = async (repo: string): Promise<void> => {
  await git(["init", "--quiet", repo]);
  await git([
    "-C",
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "--quiet",
    "--allow-empty",
    "--message",
    "Initial commit",
  ]);
};

export const makeWorld = async (): Promise<World> => {
  const dir = await mkdtemp(path.join(tmpdir(), "sandcastle-inngest-"));
  const bin = path.join(dir, "bin");
  const sandboxes = path.join(dir, "sandboxes");
  await mkdir(bin);
  await mkdir(sandboxes);
  const goFile = path.join(dir, "go");
  await writeFile(path.join(bin, "claude"), standInClaude(goFile));
  await chmod(path.join(bin, "claude"), 0o755);
  const repo = path.join(dir, "repo");
  await makeRepo(repo);
  return {
    dir,
    provider: fakeSandbox({ rootDir: sandboxes }),
    sandboxes,
    repo,
    go: async () => writeFile(goFile, ""),
    path: `${bin}:${process.env["PATH"] ?? ""}`,
  };
};

/** The one sandbox the world's provider made. */
const onlySandboxId = async (world: World): Promise<string> => {
  const [sandboxId] = await readdir(world.sandboxes);
  if (sandboxId === undefined) {
    throw new Error("no sandbox");
  }
  return sandboxId;
};

/** Resolves once the sandbox has written its finish report. */
export const reportWritten = async (world: World): Promise<void> => {
  const sandbox = await reattachSandbox({
    provider: world.provider,
    sandboxId: await onlySandboxId(world),
  });
  const status = await sandbox?.status();
  if (status?.detached?.finishReport === undefined) {
    await delay(100);
    await reportWritten(world);
  }
};
