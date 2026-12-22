import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BranchStrategy } from "@ai-hero/sandcastle";
import { claudeCode, createSandbox, opencode, run } from "@ai-hero/sandcastle";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";
import type { NativeProviderCase } from "./helpers/nativeProviders.js";
import {
  FAKE_OPENCODE,
  FAKE_OPENCODE_SESSION_ID,
} from "./helpers/fakeOpencode.js";

// run() with each native provider and the real claudeCode() agent factory,
// against a harmless fake `claude`: a shell script on a read-only mount, found
// through the host PATH. It reads its prompt from stdin, writes a session file
// into its home, commits, and prints the stream-json Claude Code would print.

// Gated like the containment suite: every provider in NATIVE_PROVIDERS runs
// the same cases, skipped on other OSes and where its tool is missing, but a
// missing tool fails when CI is set. So bwrap() runs on the Linux CI jobs and
// seatbelt() on the macOS one.

const SESSION_ID = "sess-native-e2e";
const IDENTITY = { name: "Native E2E", email: "native-e2e@example.com" };

/**
 * The idle timeout the two idle tests run under. The idle timer starts before
 * the sandbox does, so the window before the fake's first line also holds
 * the sandbox's startup: for bwrap about 0.4 s on an idle machine, up to
 * 3.5 s with the machine oversubscribed eightfold. 5 s leaves room for that,
 * and every pause the fake makes is a fraction of it.
 */
const IDLE_TIMEOUT_SECONDS = 5;

/**
 * How long the `SLOW` fake sleeps between lines: a quarter of the idle
 * timeout, so each silence has three quarters of it to spare.
 */
const SLOW_PAUSE_SECONDS = IDLE_TIMEOUT_SECONDS / 4;

/**
 * How many pauses the `SLOW` fake makes. Together they last longer than the
 * idle timeout, so only streaming keeps the agent alive.
 */
const SLOW_PAUSES = 5;

/**
 * The fake `claude`. The prompt picks its behaviour: `HANG` prints the init
 * line and then goes silent; `SLOW` streams a line every
 * `SLOW_PAUSE_SECONDS` and silence is all it adds; anything else is
 * quick. `SUBAGENT` also writes a subagent transcript where Claude Code puts
 * them. It commits the prompt and its global git email, then reports done.
 * Claude Code names its project dir from its physical cwd, hence `pwd -P`.
 */
const FAKE_CLAUDE = `#!/bin/sh
prompt=$(cat)
line() { printf '%s\\n' "$1"; }
line '{"type":"system","subtype":"init","session_id":"${SESSION_ID}"}'
case "$prompt" in
  *HANG*) sleep 60; exit 0 ;;
esac
project="$HOME/.claude/projects/$(pwd -P | sed 's/[^A-Za-z0-9]/-/g')"
mkdir -p "$project"
line '{"type":"summary","summary":"fake-session-marker"}' > "$project/${SESSION_ID}.jsonl"
case "$prompt" in
  *SUBAGENT*)
    mkdir -p "$project/${SESSION_ID}/subagents"
    line '{"type":"user","isSidechain":true,"summary":"fake-subagent-marker"}' > "$project/${SESSION_ID}/subagents/agent-a1.jsonl"
    ;;
esac
printf '%s\\n' "$prompt" > agent.txt
git config --global user.email > identity.txt
git add agent.txt identity.txt
git commit -qm "agent commit"
line '{"type":"assistant","message":{"content":[{"type":"text","text":"Working."}]}}'
case "$prompt" in
  *SLOW*)
    for _ in $(seq ${SLOW_PAUSES}); do
      sleep ${SLOW_PAUSE_SECONDS}
      line '{"type":"assistant","message":{"content":[{"type":"text","text":"Still working."}]}}'
    done
    ;;
esac
line '{"type":"assistant","message":{"content":[{"type":"text","text":"Done. <promise>COMPLETE</promise>"}]}}'
line '{"type":"result","subtype":"success","result":"Done. <promise>COMPLETE</promise>"}'
`;

/** What a test can observe about the `$HOME` an onSandboxReady hook echoed. */
interface HookHomeFacts {
  /** The hook's output, trailing newline included. */
  readonly echoed: string;
  readonly isAbsolute: boolean;
  readonly isHostHome: boolean;
  /** Whether the dir still exists after the run closed the sandbox. */
  readonly existsAfterRun: boolean;
}

const hookHomeFacts = (echoed: string): HookHomeFacts => {
  const home = echoed.trim();
  return {
    echoed,
    isAbsolute: path.isAbsolute(home),
    isHostHome: home === homedir(),
    existsAfterRun: existsSync(home),
  };
};

/**
 * The `$HOME` an onSandboxReady hook sees, per provider: the one place the
 * providers really differ in this suite. bwrap() remaps the private home to
 * /home/agent. Seatbelt can't remap paths: HOME is the private dir's real
 * path, never the host home, and it's gone once the run closes the sandbox.
 */
const EXPECTED_HOOK_HOME: Readonly<Record<string, Partial<HookHomeFacts>>> = {
  "bwrap()": { echoed: "/home/agent\n" },
  "seatbelt()": { isAbsolute: true, isHostHome: false, existsAfterRun: false },
};

const expectedHookHomeFor = (
  provider: NativeProviderCase,
): Partial<HookHomeFacts> => {
  const expected = EXPECTED_HOOK_HOME[provider.name];
  if (expected === undefined) {
    throw new Error(`No hook HOME expectation for ${provider.name}`);
  }
  return expected;
};

const escapeRegExp = (text: string): string =>
  text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

describe.each(NATIVE_PROVIDERS)(
  "run() with $name and a fake claude",
  (provider) => {
    describe.skipIf(skipsHere(provider))("on this host", () => {
      beforeAll(() => {
        assertUsable(provider);
      });

      let repo = "";
      let scratch = "";
      let fakeBin = "";
      let originalPath: string | undefined;

      const git = (...args: string[]): string =>
        execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

      /** The provider, with the fake agents' bin dir mounted read-only. */
      const sandbox = () =>
        provider.make({
          mounts: [{ hostPath: fakeBin, sandboxPath: fakeBin, readonly: true }],
        });

      beforeEach(() => {
        // macOS's tmpdir is behind the /var -> /private/var symlink. Claude
        // Code names its project dir from its physical cwd, so the repo is
        // given by its real path, as a repo under the home dir already is.
        repo = realpathSync(
          mkdtempSync(path.join(tmpdir(), "e2e-native-run-")),
        );
        scratch = realpathSync(
          mkdtempSync(path.join(tmpdir(), "e2e-native-run-scratch-")),
        );
        fakeBin = path.join(scratch, "bin");
        mkdirSync(fakeBin);
        writeFileSync(path.join(fakeBin, "claude"), FAKE_CLAUDE);
        chmodSync(path.join(fakeBin, "claude"), 0o755);
        writeFileSync(path.join(fakeBin, "opencode"), FAKE_OPENCODE);
        chmodSync(path.join(fakeBin, "opencode"), 0o755);
        originalPath = process.env["PATH"];
        process.env["PATH"] = `${fakeBin}:${originalPath ?? ""}`;

        git("init", "-b", "main");
        git("config", "user.name", IDENTITY.name);
        git("config", "user.email", IDENTITY.email);
        writeFileSync(path.join(repo, "README.md"), "# repo\n");
        git("add", ".");
        git("commit", "-m", "init");
      });

      afterEach(() => {
        process.env["PATH"] = originalPath;
        rmSync(repo, { recursive: true, force: true });
        rmSync(scratch, { recursive: true, force: true });
      });

      const runFake = async (
        prompt: string,
        options: {
          branchStrategy?: BranchStrategy;
          idleTimeoutSeconds?: number;
          hooks?: Parameters<typeof run>[0]["hooks"];
        } = {},
      ) =>
        run({
          agent: claudeCode("claude-opus-5-5", {
            sessionStorage: { hostProjectsDir: path.join(scratch, "projects") },
          }),
          sandbox: sandbox(),
          cwd: repo,
          prompt,
          branchStrategy: options.branchStrategy ?? { type: "head" },
          idleTimeoutSeconds: options.idleTimeoutSeconds,
          hooks: options.hooks,
          logging: { type: "file", path: path.join(scratch, "run.log") },
        });

      it("runs the agent CLI from the host PATH and lands its commit on head", async () => {
        const result = await runFake("Write the file.");

        expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
        expect(result.commits).toHaveLength(1);
        expect(git("show", "main:agent.txt")).toContain("Write the file.");
      }, 30_000);

      it("lands one commit on head after merge-to-head", async () => {
        const result = await runFake("Merge me.", {
          branchStrategy: { type: "merge-to-head" },
        });

        expect(result.commits).toHaveLength(1);
        expect(git("rev-list", "--count", "main")).toBe("2");
        expect(git("show", "main:agent.txt")).toContain("Merge me.");
      }, 30_000);

      it("lands one commit on the named branch", async () => {
        const result = await runFake("Branch me.", {
          branchStrategy: { type: "branch", branch: "work" },
        });

        expect(result.commits).toHaveLength(1);
        expect(git("rev-list", "--count", "main..work")).toBe("1");
        expect(git("show", "work:agent.txt")).toContain("Branch me.");
      }, 30_000);

      it("writes the host git identity into the private home, so commits carry it", async () => {
        await runFake("Commit as me.");

        expect(git("log", "-1", "--format=%an <%ae>", "main")).toBe(
          `${IDENTITY.name} <${IDENTITY.email}>`,
        );
        expect(git("show", "main:identity.txt")).toBe(IDENTITY.email);
      }, 30_000);

      it("copies the agent's session file out of the private home", async () => {
        const result = await runFake("Keep my session.");

        const sessionFile = result.iterations[0]?.sessionFilePath;
        expect(sessionFile).toBeTypeOf("string");
        expect(readFileSync(String(sessionFile), "utf8")).toContain(
          "fake-session-marker",
        );
      }, 30_000);

      it("copies the agent's subagent transcripts out of the private home", async () => {
        await runFake("Spawn a SUBAGENT.");

        const projects = path.join(scratch, "projects");
        const transcripts = readdirSync(projects, { recursive: true })
          .map(String)
          .filter((file) => path.basename(file) === "agent-a1.jsonl");
        expect(transcripts).toHaveLength(1);
        expect(transcripts[0]).toMatch(
          new RegExp(
            `${SESSION_ID}[\\\\/]subagents[\\\\/]agent-a1\\.jsonl$`,
            "u",
          ),
        );
        expect(
          readFileSync(path.join(projects, String(transcripts[0])), "utf8"),
        ).toContain("fake-subagent-marker");
      }, 30_000);

      it("captures an opencode session exported inside the sandbox", async () => {
        const result = await run({
          agent: opencode("anthropic/claude-opus-5-5", {
            sessionStorage: {
              hostSessionsDir: path.join(scratch, "opencode-sessions"),
            },
          }),
          sandbox: sandbox(),
          cwd: repo,
          prompt: "Export my session.",
          branchStrategy: { type: "head" },
          logging: { type: "file", path: path.join(scratch, "run.log") },
        });

        expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
        expect(result.iterations[0]?.sessionId).toBe(FAKE_OPENCODE_SESSION_ID);
        const sessionFile = result.iterations[0]?.sessionFilePath;
        expect(sessionFile).toBe(
          path.join(
            scratch,
            "opencode-sessions",
            `${FAKE_OPENCODE_SESSION_ID}.json`,
          ),
        );
        expect(readFileSync(String(sessionFile), "utf8")).toContain(
          "fake-opencode-marker",
        );
      }, 30_000);

      it("copies the session out of a host-path worktree under .sandcastle/worktrees", async () => {
        const result = await runFake("Keep my worktree session.", {
          branchStrategy: { type: "merge-to-head" },
        });

        const sessionFile = result.iterations[0]?.sessionFilePath;
        expect(readFileSync(String(sessionFile), "utf8")).toContain(
          "fake-session-marker",
        );
        expect(git("branch", "--list", "sandcastle/*")).toBe("");
      }, 30_000);

      it("reuses one head sandbox on a linked worktree, sessions included", async () => {
        const linked = path.join(scratch, "linked");
        git("worktree", "add", "-q", "-b", "linked", linked);
        const base = git("rev-parse", "linked");
        const session = await createSandbox({
          branchStrategy: { type: "head" },
          sandbox: sandbox(),
          cwd: linked,
        });

        const first = await session.run({
          agent: claudeCode("claude-opus-5-5", {
            sessionStorage: { hostProjectsDir: path.join(scratch, "projects") },
          }),
          prompt: "First turn.",
          logging: { type: "file", path: path.join(scratch, "run.log") },
        });
        const second = await first.resume?.("Second turn.");
        await session.close();

        expect(first.commits).toStrictEqual([
          { sha: git("rev-parse", "linked~1") },
        ]);
        expect(second?.commits).toStrictEqual([
          { sha: git("rev-parse", "linked") },
        ]);
        expect(git("rev-parse", "linked~2")).toBe(base);
        expect(
          readFileSync(String(first.iterations[0]?.sessionFilePath), "utf8"),
        ).toContain("fake-session-marker");
        expect(git("show", "linked:agent.txt")).toContain("Second turn.");
        expect(readFileSync(path.join(linked, "agent.txt"), "utf8")).toContain(
          "Second turn.",
        );
        expect(git("rev-parse", "main")).toBe(base);
      }, 30_000);

      it("keeps a slow but streaming agent alive past the idle timeout", async () => {
        const start = performance.now();
        const result = await runFake("SLOW work.", {
          idleTimeoutSeconds: IDLE_TIMEOUT_SECONDS,
        });

        expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
        expect(performance.now() - start).toBeGreaterThan(
          IDLE_TIMEOUT_SECONDS * 1000,
        );
      }, 60_000);

      it("fails an agent that goes silent past the idle timeout", async () => {
        await expect(
          runFake("HANG forever.", {
            idleTimeoutSeconds: IDLE_TIMEOUT_SECONDS,
          }),
        ).rejects.toThrow(/idle/iu);
      }, 60_000);

      it("runs onSandboxReady hooks inside the sandbox, with the private home", async () => {
        const expected = expectedHookHomeFor(provider);
        await runFake("After the hook.", {
          hooks: {
            sandbox: {
              onSandboxReady: [{ command: 'echo "$HOME" > hook-home.txt' }],
            },
          },
        });

        expect(
          hookHomeFacts(readFileSync(path.join(repo, "hook-home.txt"), "utf8")),
        ).toMatchObject(expected);
      }, 30_000);

      it(`fails a sudo onSandboxReady hook, naming ${provider.name} and pointing to docker()`, async () => {
        await expect(
          runFake("Never reached.", {
            hooks: {
              sandbox: { onSandboxReady: [{ command: "true", sudo: true }] },
            },
          }),
        ).rejects.toThrow(
          new RegExp(`${escapeRegExp(provider.name)}.*docker\\(\\)`, "su"),
        );
      }, 30_000);
    });
  },
);
