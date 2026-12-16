import type * as ChildProcess from "node:child_process";
import type * as Fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import type * as Os from "node:os";
import { FileSystem } from "@effect/platform";
import { SystemError } from "@effect/platform/Error";
import type * as PlatformNode from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";

// How seatbelt() removes its private home and temp dir: the host moves them
// to a dir the sandbox's profile never lets it write, then deletes them
// there. If they can't be moved, it leaves them.
//
// These run on any POSIX host: the host says it is macOS 15, and
// `sandbox-exec` is a stand-in that records the profile and runs the command
// with no sandbox at all. So they prove where the host deletes, and what the
// profile says about that place, not that macOS enforces the profile. The
// real Seatbelt is covered in seatbelt.test.ts.

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

const fake = vi.hoisted((): { argv: string[]; failShim: boolean } => ({
  argv: [],
  failShim: false,
}));

// Making the mktemp shim executable fails when a test says so.
vi.mock("@effect/platform-node", async (original) => {
  const real = await original<typeof PlatformNode>();
  const layer = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return {
        ...fs,
        chmod: (p: string, mode: number) =>
          fake.failShim && p.endsWith("/bin/mktemp")
            ? Effect.fail(
                new SystemError({
                  reason: "PermissionDenied",
                  module: "FileSystem",
                  method: "chmod",
                  pathOrDescriptor: p,
                }),
              )
            : fs.chmod(p, mode),
      };
    }),
  ).pipe(Layer.provide(real.NodeFileSystem.layer));
  return { ...real, NodeFileSystem: { ...real.NodeFileSystem, layer } };
});

vi.mock("node:os", async (original) => ({
  ...(await original<typeof Os>()),
  release: () => "24.0.0",
}));

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof Fs>();
  return {
    ...fs,
    existsSync: (p: string) => p === SANDBOX_EXEC || fs.existsSync(p),
  };
});

vi.mock("node:child_process", async (original) => {
  const real = await original<typeof ChildProcess>();
  /** The command `sandbox-exec` was asked to run, without it. */
  const unwrapped = (file: string, args: string[]): [string, string[]] => {
    if (file !== "/usr/bin/sandbox-exec") {
      return [file, args];
    }
    const [command = "", ...rest] = args.slice(args.indexOf("--") + 1);
    return command === "/usr/bin/true" ? ["true", rest] : [command, rest];
  };
  return {
    ...real,
    spawn: (file: string, args: string[], options: object) => {
      if (file === "/usr/bin/sandbox-exec") {
        fake.argv = args;
      }
      return real.spawn(...unwrapped(file, args), options);
    },
    spawnSync: (file: string, args: string[], options: object) =>
      real.spawnSync(...unwrapped(file, args), options),
  };
});

const isWithin = (p: string, root: string): boolean =>
  p === root || p.startsWith(`${root}/`);

/**
 * Whether the recorded profile lets the sandbox write `p`: the last of its
 * subpath rules about writes that matches wins, as in Seatbelt.
 */
const profileAllowsWrite = (p: string): boolean => {
  const profile = fake.argv[fake.argv.indexOf("-p") + 1] ?? "";
  const params = new Map(
    fake.argv
      .filter((arg) => arg.startsWith("-D"))
      .map((arg) => {
        const [key = "", ...value] = arg.slice(2).split("=");
        return [key, value.join("=")] as const;
      }),
  );
  let allowed = false;
  for (const rule of profile.split(/\n(?=\(|;)/u)) {
    const roots = [...rule.matchAll(/\(subpath \(param "(?<key>\w+)"\)\)/gu)];
    if (
      /^\((?:allow|deny) [^()]*file-write\*/u.test(rule) &&
      roots.some((m) =>
        isWithin(p, params.get(m.groups?.["key"] ?? "") ?? "\0"),
      )
    ) {
      allowed = rule.startsWith("(allow");
    }
  }
  return allowed;
};

const isRoot = process.getuid?.() === 0;

// Root ignores the dir modes these tests hold a deletion or a move up with.
describe.skipIf(process.platform === "win32" || isRoot)(
  "seatbelt() removing its private dirs",
  () => {
    const { platform } = process;
    let work = "";
    let hostTmp = "";
    let repo = "";
    let originalTmpdir: string | undefined;
    /** Takes the sandbox's exit listener off again. */
    let closeAgain = async (): Promise<void> => undefined;

    beforeEach(() => {
      work = realpathSync(
        mkdtempSync(path.join(tmpdir(), "e2e-seatbelt-dirs-")),
      );
      hostTmp = path.join(work, "host-tmp");
      repo = path.join(work, "repo");
      mkdirSync(hostTmp);
      mkdirSync(repo);
      originalTmpdir = process.env["TMPDIR"];
      process.env["TMPDIR"] = hostTmp;
      Object.defineProperty(process, "platform", { value: "darwin" });
    });

    afterEach(async () => {
      await closeAgain();
      Object.defineProperty(process, "platform", { value: platform });
      process.env["TMPDIR"] = originalTmpdir;
      for (const held of found("held")) {
        chmodSync(held, 0o700);
      }
      rmSync(work, { recursive: true, force: true });
    });

    /** Every path under the host's temp dir whose last part is `name`. */
    const found = (name: string): string[] =>
      readdirSync(hostTmp, { recursive: true, encoding: "utf8" })
        .filter((entry) => path.basename(entry) === name)
        .map((entry) => path.join(hostTmp, entry));

    /**
     * Opens a sandbox and plants a file in its home, in a dir that can't be
     * emptied: whatever deletes the home has to stop there, so the file
     * shows where the host was deleting.
     */
    const open = async (mounts: readonly string[] = []) => {
      const existing = new Set(process.listeners("exit"));
      const handle = await seatbelt({
        mounts: mounts.map((p) => ({ hostPath: p, sandboxPath: p })),
      }).create({
        worktreePath: repo,
        hostRepoPath: repo,
        mounts: [{ hostPath: repo, sandboxPath: repo }],
        env: {},
      });
      closeAgain = async () => handle.close();
      const home = handle.sandboxHomedir ?? "";
      const planted = await handle.exec(
        'mkdir "$HOME/held" && echo kept > "$HOME/held/planted" && chmod 500 "$HOME/held"',
      );
      expect(planted.exitCode).toBe(0);
      return {
        handle,
        root: path.dirname(home),
        planted: path.join(home, "held", "planted"),
        /** Runs what Sandcastle does when the process exits with no close(). */
        exitProcess: () => {
          for (const listener of process.listeners("exit")) {
            if (!existing.has(listener)) {
              listener.call(process, 0);
            }
          }
        },
      };
    };

    type Opened = Awaited<ReturnType<typeof open>>;

    const ENDINGS: readonly {
      readonly name: string;
      readonly end: (opened: Opened) => Promise<void>;
    }[] = [
      { name: "close()", end: async ({ handle }) => handle.close() },
      {
        name: "process exit",
        end: async ({ exitProcess }) => {
          exitProcess();
        },
      },
    ];

    describe.each(ENDINGS)("on $name", ({ end }) => {
      it("moves them out of the sandbox's reach before deleting anything in them", async () => {
        const opened = await open();
        expect(profileAllowsWrite(opened.planted)).toBe(true);

        await end(opened);

        expect(existsSync(opened.root)).toBe(false);
        const left = found("planted");
        expect(left).toHaveLength(1);
        expect(left.map((p) => profileAllowsWrite(p))).toStrictEqual([false]);
      });

      it("moves them out of reach even when a writable mount covers the temp dir", async () => {
        const opened = await open([work]);
        expect(profileAllowsWrite(path.join(hostTmp, "other"))).toBe(true);

        await end(opened);

        expect(existsSync(opened.root)).toBe(false);
        const left = found("planted");
        expect(left).toHaveLength(1);
        expect(left.map((p) => profileAllowsWrite(p))).toStrictEqual([false]);
      });

      it("moves them out of reach when the temp dir is reached through a symlink", async () => {
        // As macOS's is: /var leads to /private/var, and Seatbelt matches
        // real paths.
        const linkedTmp = path.join(work, "linked-tmp");
        symlinkSync(hostTmp, linkedTmp);
        process.env["TMPDIR"] = linkedTmp;
        const opened = await open([linkedTmp]);
        expect(isWithin(opened.root, hostTmp)).toBe(true);
        expect(profileAllowsWrite(path.join(hostTmp, "other"))).toBe(true);
        expect(profileAllowsWrite(opened.planted)).toBe(true);

        await end(opened);

        expect(existsSync(opened.root)).toBe(false);
        const left = found("planted");
        expect(left).toHaveLength(1);
        expect(left.map((p) => profileAllowsWrite(p))).toStrictEqual([false]);
      });

      it("deletes nothing when they can't be moved", async () => {
        const opened = await open();
        // Nothing here holds a deletion up, so one in place would show.
        chmodSync(path.dirname(opened.planted), 0o700);
        // A temp dir cleaner took the place they'd move to.
        const others = readdirSync(hostTmp).filter(
          (entry) => entry !== path.basename(opened.root),
        );
        for (const entry of others) {
          rmSync(path.join(hostTmp, entry), { recursive: true });
        }

        await end(opened);

        expect(existsSync(opened.planted)).toBe(true);
      });
    });

    it("leaves nothing in the temp dir when it can't finish making them", async () => {
      fake.failShim = true;
      try {
        await expect(
          seatbelt().create({
            worktreePath: repo,
            hostRepoPath: repo,
            mounts: [{ hostPath: repo, sandboxPath: repo }],
            env: {},
          }),
        ).rejects.toThrow(/private dirs/u);
      } finally {
        fake.failShim = false;
      }

      expect(readdirSync(hostTmp)).toStrictEqual([]);
    });

    it("leaves nothing in the temp dir after close()", async () => {
      const { handle, planted } = await open();
      chmodSync(path.dirname(planted), 0o700);

      await handle.close();

      expect(readdirSync(hostTmp)).toStrictEqual([]);
    });
  },
  // A sandbox, a planted file and a close() each; slow under load.
  20_000,
);
