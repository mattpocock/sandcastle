import { execFileSync } from "node:child_process";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { ExecOptions, ExecResult, Sandbox } from "@ai-hero/sandcastle/v1";
import { hostPath } from "./finishReportReceiver.js";

// What the bundled task tests stand on: a stub `claude` for the sandbox's
// PATH, a bare repo standing in for GitHub, the caller's setup that clones it
// into the sandbox, and a handle whose `exec` calls are recorded. POSIX only.

/**
 * A stub `claude` in `dir/bin`, with a `gh` that always fails beside it
 * unless one is there already. It writes what it was run with to `dir`
 * (the prompt from its first stream-json message),
 * prints the first of `lines`, waits for `dir/go` when `waitForGo`, runs
 * `script` (shell, in the session's working directory) when given, then
 * prints the rest. A failing `script` doesn't stop it.
 */
export const stubClaude = async (
  dir: string,
  lines: readonly string[],
  options: { readonly waitForGo?: boolean; readonly script?: string } = {},
) => {
  const bin = path.join(dir, "bin");
  await mkdir(bin, { recursive: true });
  const [first = "", ...rest] = lines;
  await writeFile(path.join(dir, "first.jsonl"), `${first}\n`);
  await writeFile(path.join(dir, "rest.jsonl"), `${rest.join("\n")}\n`);
  await writeFile(path.join(dir, "script.sh"), `${options.script ?? ""}\n`);
  const wait =
    options.waitForGo === true
      ? `while [ ! -f "${dir}/go" ]; do sleep 0.05; done`
      : "";
  const script = [
    "#!/bin/sh",
    `env > "${dir}/agent-env.txt"`,
    `pwd -P > "${dir}/agent-cwd.txt"`,
    `printf '%s\\n' "$*" > "${dir}/agent-argv.txt"`,
    // Claude Code reads its prompt as the first stream-json message on stdin.
    "IFS= read -r message",
    `printf '%s\\n' "$message" | node -e 'let s="";process.stdin.on("data",(d)=>{s+=d}).on("end",()=>{process.stdout.write(JSON.parse(s).message.content)})' > "${dir}/agent-prompt.txt"`,
    `cat "${dir}/first.jsonl"`,
    wait,
    `sh "${dir}/script.sh" > "${dir}/script.log" 2>&1 < /dev/null`,
    `cat "${dir}/rest.jsonl"`,
  ].join("\n");
  await writeFile(path.join(bin, "claude"), `${script}\n`);
  await chmod(path.join(bin, "claude"), 0o755);
  // The tasks whose agents use pull requests check for `gh`.
  await writeFile(path.join(bin, "gh"), "#!/bin/sh\nexit 1\n", {
    flag: "wx",
    mode: 0o755,
  }).catch((error: unknown) => {
    if (
      !(error instanceof Error && "code" in error && error.code === "EEXIST")
    ) {
      throw error;
    }
  });
  return {
    env: { PATH: `${bin}:${hostPath()}` },
    read: async (file: string) => readFile(path.join(dir, file), "utf8"),
    go: async () => writeFile(path.join(dir, "go"), ""),
  };
};

/** A bare repo named `widgets.git` with one commit holding a README. */
export const bareRepo = async (dir: string): Promise<string> => {
  const origin = path.join(dir, "widgets.git");
  const seed = path.join(dir, "seed");
  const git = (...args: string[]): void => {
    execFileSync("git", args, { stdio: "ignore" });
  };
  git("init", "--quiet", "--bare", origin);
  git("init", "--quiet", seed);
  await writeFile(path.join(seed, "README.md"), "# Widgets\n");
  const author = ["-C", seed, "-c", "user.name=t", "-c", "user.email=t@t"];
  git(...author, "add", ".");
  git(...author, "commit", "--quiet", "-m", "seed");
  git(...author, "push", "--quiet", origin, "HEAD:refs/heads/main");
  git("-C", origin, "symbolic-ref", "HEAD", "refs/heads/main");
  return origin;
};

/**
 * The caller's setup: clones the repo at `origin` into `directory`, relative
 * to the sandbox's working directory, with the sandbox's own `exec`.
 */
export const checkout = async (
  sandbox: Sandbox,
  origin: string,
  directory: string,
): Promise<void> => {
  await sandbox.exec({ command: `git clone --quiet ${origin} ${directory}` });
};

/**
 * Does what an agent does with `implement`'s git steps: runs, in `directory`
 * on the host, the git commands of the prompt's branch step (its "- Switch"
 * or "- Create" line), in order.
 */
export const runSteps = (directory: string, prompt: string): void => {
  const step = prompt
    .split("\n")
    .find((line) => line.startsWith("- Switch") || line.startsWith("- Create"));
  if (step === undefined) {
    throw new Error("the prompt has no branch step");
  }
  for (const match of step.matchAll(/`(?<command>git [^`]+)`/gu)) {
    execFileSync("sh", ["-c", match.groups?.command ?? ""], {
      cwd: directory,
      stdio: "ignore",
    });
  }
};

/** The sandbox with the options of every `exec` it's given recorded in `calls`. */
export const spied = (sandbox: Sandbox, calls: ExecOptions[]): Sandbox => {
  function exec(
    input: string | (ExecOptions & { readonly allowFailure?: false }),
  ): Promise<ExecResult<0>>;
  function exec(
    options: ExecOptions & { readonly allowFailure: true },
  ): Promise<ExecResult>;
  async function exec(input: string | ExecOptions): Promise<ExecResult> {
    calls.push(typeof input === "string" ? { command: input } : input);
    if (typeof input === "string") {
      return sandbox.exec(input);
    }
    return input.allowFailure === true
      ? sandbox.exec({ ...input, allowFailure: true })
      : sandbox.exec({ ...input, allowFailure: false });
  }
  return { ...sandbox, exec };
};

/**
 * `PATH` (the host's by default) with no `tool` on it: each of its
 * directories that has `tool` is swapped for a copy under `dir` made of
 * links to everything else in it.
 */
export const pathWithout = async (
  dir: string,
  tool: string,
  pathValue: string = hostPath(),
): Promise<string> => {
  const entries = pathValue.split(":").filter((entry) => entry !== "");
  const swapped = await Promise.all(
    entries.map(async (entry, index) => {
      const names = await readdir(entry).catch((): string[] => []);
      if (!names.includes(tool)) {
        return entry;
      }
      const copy = path.join(dir, `without-${tool}-${index}`);
      await mkdir(copy, { recursive: true });
      await Promise.all(
        names
          .filter((name) => name !== tool)
          .map(async (name) =>
            symlink(path.join(entry, name), path.join(copy, name)),
          ),
      );
      return copy;
    }),
  );
  return swapped.join(":");
};
