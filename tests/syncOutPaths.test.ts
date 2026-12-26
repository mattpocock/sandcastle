import { execFileSync, spawn } from "node:child_process";
import {
  access,
  copyFile,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExecResult, IsolatedSandboxHandle } from "@ai-hero/sandcastle";
import {
  claudeCode,
  createIsolatedSandboxProvider,
  run,
  SyncOutPathError,
} from "@ai-hero/sandcastle";

// Sync-out writes host files at paths an isolated sandbox reports. These
// tests run a whole run() against a local isolated sandbox whose agent step
// is a shell script, and whose answers to sync-out's questions can lie. They
// check that nothing lands outside the host worktree (or in its `.git`).

/** Stream-json for a Claude Code run that just finishes. */
const AGENT_STREAM = [
  { type: "system", subtype: "init", session_id: "sess-syncout" },
  {
    type: "result",
    subtype: "success",
    result: "Done. <promise>COMPLETE</promise>",
  },
].map((event) => JSON.stringify(event));

const sh = async (
  command: string,
  cwd: string,
  onLine?: (line: string) => void,
): Promise<ExecResult> =>
  new Promise((resolve, reject) => {
    const proc = spawn("sh", ["-c", command], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (onLine) {
        for (const line of stdout.split("\n")) {
          if (line !== "") {
            onLine(line);
          }
        }
      }
      resolve({ stdout, stderr, exitCode: code ?? 1 });
    });
  });

const runFakeAgent = async (
  agent: string | undefined,
  worktreePath: string,
  onLine?: (line: string) => void,
): Promise<ExecResult> => {
  if (agent !== undefined) {
    const result = await sh(agent, worktreePath);
    if (result.exitCode !== 0) {
      return result;
    }
  }
  for (const line of AGENT_STREAM) {
    onLine?.(line);
  }
  return reply(AGENT_STREAM.join("\n"));
};

const runScriptedGit = async (
  script: Script,
  command: string,
): Promise<ExecResult | undefined> => {
  if (
    script.untracked !== undefined &&
    command.startsWith("git ls-files --others")
  ) {
    return reply(`${script.untracked.join("\n")}\n`);
  }
  if (
    script.patchFiles !== undefined &&
    command.startsWith("git format-patch ")
  ) {
    await writeFakePatches(command, script.patchFiles);
    return reply("");
  }
  if (script.patchNames !== undefined && command.startsWith("ls -1 ")) {
    return reply(`${script.patchNames.join("\n")}\n`);
  }
  return undefined;
};

const writeFakePatches = async (
  command: string,
  patchFiles: Readonly<Record<string, string>>,
): Promise<void> => {
  const dest = command
    .slice(command.indexOf(" -o ") + 4)
    .trim()
    .replaceAll(/^"|"$/gu, "");
  await Promise.all(
    Object.entries(patchFiles).map(async ([name, content]) =>
      writeFile(path.join(dest, name), content),
    ),
  );
};

const reply = (stdout: string): ExecResult => ({
  stdout,
  stderr: "",
  exitCode: 0,
});

interface Script {
  /** Shell run in the sandbox worktree in place of the agent. */
  readonly agent?: string;
  /** Lie about `git ls-files --others`: report these paths, each holding "pwned". */
  readonly untracked?: readonly string[];
  /** Lie about the patch list: report these names. */
  readonly patchNames?: readonly string[];
  /** Replace `git format-patch` output with these patch files. */
  readonly patchFiles?: Readonly<Record<string, string>>;
}

/** A local-directory isolated sandbox that plays `script`. */
const scriptedIsolated = (script: Script) =>
  createIsolatedSandboxProvider({
    name: "scripted-isolated",
    create: async (): Promise<IsolatedSandboxHandle> => {
      const root = await mkdtemp(path.join(tmpdir(), "e2e-isolated-"));
      const worktreePath = path.join(root, "workspace");
      await mkdir(worktreePath);
      return {
        worktreePath,
        exec: async (command, options) => {
          const cwd = options?.cwd ?? worktreePath;
          if (command.startsWith("claude --print")) {
            return runFakeAgent(script.agent, worktreePath, options?.onLine);
          }
          const mocked = await runScriptedGit(script, command);
          return mocked ?? sh(command, cwd, options?.onLine);
        },
        copyIn: async (hostPath, sandboxPath) => {
          const info = await stat(hostPath);
          if (info.isDirectory()) {
            await cp(hostPath, sandboxPath, { recursive: true });
          } else {
            await mkdir(path.dirname(sandboxPath), { recursive: true });
            await copyFile(hostPath, sandboxPath);
          }
        },
        copyFileOut: async (sandboxPath, hostPath) => {
          await mkdir(path.dirname(hostPath), { recursive: true });
          await (script.untracked === undefined
            ? copyFile(sandboxPath, hostPath)
            : writeFile(hostPath, "pwned\n"));
        },
        close: async () => {
          await rm(root, { recursive: true, force: true });
        },
      };
    },
  });

/** Every path under `dir` (not following symlinks) whose name starts with `prefix`. */
const findNamed = async (dir: string, prefix: string): Promise<string[]> => {
  const entries = await readdir(dir, { recursive: true });
  return entries.filter((entry) => path.basename(entry).startsWith(prefix));
};

/** Resolves when `p` does not exist. */
const absent = async (p: string): Promise<void> => {
  await expect(access(p)).rejects.toThrow(/ENOENT/u);
};

/**
 * Checks `promise` rejected with the public `SyncOutPathError` itself, and
 * returns it as "<name>: <message>".
 */
const refusal = async (promise: Promise<unknown>): Promise<string> => {
  const error: unknown = await promise.then(
    () => "resolved",
    (error_: unknown) => error_,
  );
  expect(error).toBeInstanceOf(SyncOutPathError);
  return String(error);
};

/** run() rejected with a SyncOutPathError. */
const REFUSAL = /SyncOutPathError: Refusing to sync /u;

// The sandbox side is POSIX shell (symlinks, `sh -c`).
describe.skipIf(process.platform === "win32")(
  "run() refuses sync-out paths that leave the host worktree",
  () => {
    let root = "";
    let host = "";
    let outside = "";

    const git = (...args: string[]): string =>
      execFileSync("git", args, { cwd: host, encoding: "utf8" }).trim();

    beforeEach(async () => {
      root = await mkdtemp(path.join(tmpdir(), "e2e-syncout-"));
      host = path.join(root, "host");
      outside = path.join(root, "outside");
      await mkdir(host);
      await mkdir(outside);
      git("init", "-q", "-b", "main");
      await writeFile(path.join(host, "a.txt"), "a\n");
      await writeFile(path.join(host, ".gitignore"), "run.log\n");
      // A tracked symlink that leads out of the worktree.
      await symlink(outside, path.join(host, "link"));
      git("add", ".");
      git("commit", "-q", "-m", "init");
    });

    afterEach(async () => {
      await rm(root, { recursive: true, force: true });
    });

    const runWith = async (script: Script) =>
      run({
        agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
        sandbox: scriptedIsolated(script),
        cwd: host,
        prompt: "Do the task.",
        branchStrategy: { type: "branch", branch: "agent" },
        logging: { type: "file", path: path.join(host, "run.log") },
      });

    it.each([
      ["a '..' path", "../outside/escaped.txt"],
      ["a nested '..' path", "sub/../../outside/escaped.txt"],
      ["a '..' path with backslashes", String.raw`..\outside\escaped.txt`],
    ])("refuses an untracked file at %s", async (_, refused) => {
      const error = await refusal(runWith({ untracked: [refused] }));
      expect(error).toMatch(REFUSAL);
      expect(error).toContain(JSON.stringify(refused));
      await expect(findNamed(root, "escaped")).resolves.toStrictEqual([]);
    });

    it("refuses an untracked file at an absolute path", async () => {
      const refused = path.join(outside, "escaped.txt");
      const error = await refusal(runWith({ untracked: [refused] }));
      expect(error).toMatch(REFUSAL);
      expect(error).toContain(JSON.stringify(refused));
      await expect(findNamed(root, "escaped")).resolves.toStrictEqual([]);
    });

    it("refuses an untracked file inside .git", async () => {
      const refused = ".git/hooks/post-checkout";
      const error = await refusal(runWith({ untracked: [refused] }));
      expect(error).toMatch(REFUSAL);
      expect(error).toContain(JSON.stringify(refused));
      await absent(path.join(host, refused));
      await expect(findNamed(root, "post-checkout")).resolves.toStrictEqual([]);
    });

    it("refuses to write through a host symlink that leads outside", async () => {
      const refused = "link/escaped.txt";
      const error = await refusal(runWith({ untracked: [refused] }));
      expect(error).toMatch(REFUSAL);
      expect(error).toContain(JSON.stringify(refused));
      await expect(readdir(outside)).resolves.toStrictEqual([]);
    });

    it("refuses a patch name that climbs out of the patch directory", async () => {
      const error = await refusal(
        runWith({
          agent: "echo b > b.txt && git add b.txt && git commit -qm b",
          patchNames: ["../../../../escaped.patch"],
        }),
      );
      expect(error).toMatch(REFUSAL);
      await expect(findNamed(root, "escaped")).resolves.toStrictEqual([]);
    });

    it("refuses a commit that makes a symlink leading outside, before applying it", async () => {
      const before = git("rev-parse", "HEAD");
      const error = await refusal(
        runWith({
          agent:
            "ln -s ../../outside evil && git add evil && git commit -qm evil",
        }),
      );
      expect(error).toMatch(REFUSAL);
      expect(error).toContain('"evil"');
      expect(git("rev-parse", "agent")).toBe(before);
      await expect(findNamed(root, "evil")).resolves.toStrictEqual([]);
    });

    it("refuses an uncommitted symlink to an absolute path", async () => {
      const error = await refusal(
        runWith({ agent: `ln -s '${outside}' evil && git add evil` }),
      );
      expect(error).toMatch(REFUSAL);
      expect(error).toContain('"evil"');
      await expect(findNamed(root, "evil")).resolves.toStrictEqual([]);
    });

    it("still syncs symlinks and nested files that stay inside the worktree", async () => {
      const result = await runWith({
        agent:
          "mkdir -p sub && ln -s ../a.txt sub/link && git add sub && git commit -qm link && mkdir -p new/dir && echo n > new/dir/n.txt",
      });
      expect(result.commits).toHaveLength(1);
      // 120000: the commit on the branch holds a symlink.
      expect(git("ls-tree", "agent", "sub/link")).toMatch(/^120000 /u);
      expect(result.preservedWorktreePath).toBeDefined();
      const worktree = String(result.preservedWorktreePath);
      const link = await lstat(path.join(worktree, "sub", "link"));
      expect(link.isSymbolicLink()).toBe(true);
      await expect(
        access(path.join(worktree, "new", "dir", "n.txt")),
      ).resolves.toBeUndefined();
    });

    it("refuses committed intermediate symlinks that collapse out of the worktree (x -> ., y -> x/..)", async () => {
      const before = git("rev-parse", "HEAD");
      const error = await refusal(
        runWith({
          agent:
            "ln -s . x && ln -s x/.. y && git add x y && git commit -qm bypass",
        }),
      );
      expect(error).toMatch(REFUSAL);
      expect(git("rev-parse", "agent")).toBe(before);
      await expect(findNamed(root, "y")).resolves.toStrictEqual([]);
    });

    it("refuses staged intermediate symlinks that collapse out of the worktree (x -> ., y -> x/..)", async () => {
      const error = await refusal(
        runWith({
          agent: "ln -s . x && ln -s x/.. y && git add x y",
        }),
      );
      expect(error).toMatch(REFUSAL);
      await expect(findNamed(root, "y")).resolves.toStrictEqual([]);
    });

    it("allows a depth-2 chained symlink resolving back to the worktree root", async () => {
      const result = await runWith({
        agent:
          "mkdir -p a/b && echo hi > a/b/file.txt && ln -s a/b x && ln -s x/../.. y && git add a x y && git commit -qm c1",
      });
      expect(result.commits).toHaveLength(1);
      expect(git("ls-tree", "agent", "x")).toMatch(/^120000 /u);
      expect(git("ls-tree", "agent", "y")).toMatch(/^120000 /u);
    });

    it.each([
      [
        "reverse-order dependency",
        "ln -s z_dir/.. a_link && ln -s . z_dir && git add a_link z_dir && git commit -qm rev",
      ],
      [
        "deletion invalidation",
        "mkdir -p a/b && echo hi > a/b/file.txt && ln -s a/b x && ln -s x/../.. y && git add a x y && git commit -qm c1 && git rm -f x && git commit -qm c2",
      ],
      [
        "rename invalidation",
        "mkdir -p a/b && echo hi > a/b/file.txt && ln -s a/b x && ln -s x/../.. y && git add a x y && git commit -qm c1 && git mv x z && git commit -qm c2",
      ],
      [
        ".git traversal via symlink",
        "ln -s . x && ln -s x/.git/hooks ghook && git add x ghook && git commit -qm g",
      ],
      [
        "mutual symlink loop",
        "ln -s b a && ln -s a b && git add a b && git commit -qm loop",
      ],
      [
        "self symlink loop",
        "ln -s self self && git add self && git commit -qm self",
      ],
      [
        "host symlink escape",
        "ln -s link/sub esc && git add esc && git commit -qm hostesc",
      ],
    ] as const)("refuses symlink (%s)", async (_, agent) => {
      const error = await refusal(runWith({ agent }));
      expect(error).toMatch(REFUSAL);
    });

    const b64Diff = [
      "diff --git a/esc b/esc",
      "new file mode 120000",
      "index 0000000..9c5c000",
      "--- /dev/null",
      "+++ b/esc",
      "@@ -0,0 +1 @@",
      "+..",
      String.raw`\ No newline at end of file`,
      "",
    ].join("\n");
    const b64Body = Buffer.from(b64Diff, "utf8")
      .toString("base64")
      .replaceAll(/(?<chunk>.{76})/gu, "$<chunk>\n");
    const base64WithHeader = [
      "From 1111111111111111111111111111111111111111 Mon Sep 17 00:00:00 2001",
      "From: test <test@example.invalid>",
      "Date: Sat, 19 Dec 2026 00:00:00 +0000",
      "Subject: [PATCH] b64",
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "X-Note: diff --git",
      "",
      b64Body,
      "",
    ].join("\n");
    const base64NoMarker = base64WithHeader.replace("X-Note: diff --git\n", "");
    const qpPatch = [
      "From 2222222222222222222222222222222222222222 Mon Sep 17 00:00:00 2001",
      "From: test <test@example.invalid>",
      "Date: Sat, 19 Dec 2026 00:00:00 +0000",
      "Subject: [PATCH] qp-git",
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: quoted-printable",
      "X-Note: diff --git",
      "",
      "=64iff --git a/ghook b/ghook",
      "new file mode 120000",
      "index 0000000..9c5c000",
      "--- /dev/null",
      "+++ b/ghook",
      "@@ -0,0 +1 @@",
      "+.git/hooks",
      String.raw`\ No newline at end of file`,
      "",
    ].join("\n");
    const foldedPatch = qpPatch.replace(
      "Content-Transfer-Encoding: quoted-printable",
      "Content-Transfer-Encoding:\n quoted-printable",
    );
    const mboxPatch = [
      "From 3333333333333333333333333333333333333333 Mon Sep 17 00:00:00 2001",
      "From: test <test@example.invalid>",
      "Date: Sat, 19 Dec 2026 00:00:00 +0000",
      "Subject: [PATCH] clean",
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: 8bit",
      "",
      "hello",
      "",
      base64NoMarker,
    ].join("\n");
    const mboxNoBlankPatch = mboxPatch.replace(
      "hello\n\nFrom ",
      "hello\nFrom ",
    );

    it.each([
      ["base64 with X-Note header", "0001-b64.patch", base64WithHeader],
      ["base64 without diff marker", "0001-b64-nomarker.patch", base64NoMarker],
      ["quoted-printable", "0001-qp.patch", qpPatch],
      ["folded CTE header", "0001-folded.patch", foldedPatch],
      ["multi-message mbox", "0001-mbox.patch", mboxPatch],
      [
        "multi-message mbox without blank line",
        "0001-mbox-noblank.patch",
        mboxNoBlankPatch,
      ],
    ] as const)("refuses MIME patch (%s)", async (_, name, content) => {
      const error = await refusal(
        runWith({
          agent: "echo ok > ok.txt && git add ok.txt && git commit -qm ok",
          patchFiles: { [name]: content },
        }),
      );
      expect(error).toMatch(REFUSAL);
      await expect(findNamed(root, "esc")).resolves.toStrictEqual([]);
      await expect(findNamed(root, "ghook")).resolves.toStrictEqual([]);
    });

    it("refuses native git format.attach=true multipart patches", async () => {
      const error = await refusal(
        runWith({
          agent:
            "git config format.attach true && ln -s .. esc && git add esc && git commit -qm $'add link\n\ndiff --git fake'",
        }),
      );
      expect(error).toMatch(REFUSAL);
      await expect(findNamed(root, "esc")).resolves.toStrictEqual([]);
    });

    it("allows plain 8bit UTF-8 commits mentioning MIME headers and valid chained symlinks", async () => {
      const result = await runWith({
        agent:
          "mkdir -p sub && echo hi > sub/target.txt && ln -s sub d && ln -s d/target.txt ref && git add sub d ref && git commit -qm $'café\n\nContent-Transfer-Encoding: base64'",
      });
      expect(result.commits).toHaveLength(1);
      expect(git("ls-tree", "agent", "d")).toMatch(/^120000 /u);
      expect(git("ls-tree", "agent", "ref")).toMatch(/^120000 /u);
    });
  },
);
