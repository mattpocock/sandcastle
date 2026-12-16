import { execFileSync, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";
import { spawnSandboxHolder } from "./helpers/sandboxHolder.js";

// A SIGTERM can reach the host before bwrap has reported the sandbox's PID 1
// on its info fd, even before bwrap has forked it. A fake bwrap first on PATH
// holds the holder's exec in that window: for its `sleep` only, it forks
// children (none, one, or one every few ms) and waits, without reporting
// any, for longer than a test runs. Only then would it exec the real bwrap,
// so the shutdown always meets an exec bwrap hasn't reported.

const BWRAP = NATIVE_PROVIDERS.find((p) => p.name === "bwrap()");
if (BWRAP === undefined) {
  throw new Error("NATIVE_PROVIDERS has no bwrap() entry");
}

const hasPython = (): boolean =>
  spawnSync("python3", ["--version"], { stdio: "ignore" }).status === 0;

/** The holder's command is `sleep <HOLD_SECONDS>`: the fake holds only that exec. */
const HOLD_SECONDS = "61";

/** How the fake forks while it holds the exec. */
type Forks = "none" | "one" | "many";

/** The fake's own processes, by PID: it and every child it forked share its command line. */
const fakeProcesses = (fake: string): number[] =>
  readdirSync("/proc")
    .filter((name) => /^\d+$/u.test(name))
    .filter((name) => {
      try {
        const cmdline = readFileSync(`/proc/${name}/cmdline`, "utf8");
        const stat = readFileSync(`/proc/${name}/stat`, "utf8");
        const state = stat.slice(stat.lastIndexOf(")") + 2);
        return cmdline.includes(fake) && !/^[ZX]/u.test(state);
      } catch {
        return false;
      }
    })
    .map(Number);

describe.skipIf(skipsHere(BWRAP) || !hasPython())(
  "bwrap() shutdown before the sandbox's PID 1 is reported",
  () => {
    beforeAll(() => {
      assertUsable(BWRAP);
    });

    let repo = "";
    let binDir = "";
    let hostTmp = "";
    let originalTmpdir: string | undefined;

    const fake = (): string => path.join(binDir, "bwrap");
    const marker = (name: string): string => path.join(binDir, name);

    beforeEach(() => {
      repo = mkdtempSync(path.join(tmpdir(), "e2e-bwrap-unreported-"));
      const git = (...args: string[]): void => {
        execFileSync("git", args, { cwd: repo, stdio: "ignore" });
      };
      git("init", "-b", "main");
      writeFileSync(path.join(repo, "README.md"), "# repo\n");
      git("add", ".");
      git("commit", "-m", "init");
      binDir = mkdtempSync(path.join(tmpdir(), "e2e-fake-bwrap-"));
      // The holder inherits TMPDIR, so its private dirs land here.
      hostTmp = mkdtempSync(path.join(tmpdir(), "e2e-bwrap-host-tmp-"));
      originalTmpdir = process.env["TMPDIR"];
      process.env["TMPDIR"] = hostTmp;
    });

    afterEach(() => {
      // Whatever the shutdown left running of the fake.
      for (const pid of fakeProcesses(fake())) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Already gone.
        }
      }
      vi.unstubAllEnvs();
      process.env["TMPDIR"] = originalTmpdir;
      for (const dir of [repo, binDir, hostTmp]) {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    const privateDirs = (): string[] =>
      readdirSync(hostTmp).filter((name) =>
        name.startsWith("sandcastle-bwrap-"),
      );

    /**
     * Puts the fake bwrap first on PATH. Holding the exec, it writes
     * `holding` (the PID of its first child, or nothing) once, and each
     * child's PID to `children`; `execed` only if it ever gets to exec the
     * real bwrap.
     */
    const useFakeBwrap = (forks: Forks): void => {
      const realBwrap = execFileSync("sh", ["-c", "command -v bwrap"], {
        encoding: "utf8",
      }).trim();
      const q = JSON.stringify;
      writeFileSync(
        fake(),
        [
          "#!/usr/bin/env python3",
          "import os, sys, time",
          "args = sys.argv[1:]",
          "def fork():",
          "    pid = os.fork()",
          "    if pid == 0:",
          "        time.sleep(120)",
          "        os._exit(0)",
          `    with open(${q(marker("children"))}, "a") as f:`,
          String.raw`        f.write(f"{pid}\n")`,
          "    return str(pid)",
          "def holding(child):",
          `    with open(${q(marker("holding.tmp"))}, "w") as f:`,
          "        f.write(child)",
          `    os.rename(${q(marker("holding.tmp"))}, ${q(marker("holding"))})`,
          `if args and args[-1] == "sleep ${HOLD_SECONDS}":`,
          `    forks = ${q(forks)}`,
          '    holding(fork() if forks == "one" else "")',
          '    if forks == "many":',
          "        for _ in range(5000):",
          "            fork()",
          "            time.sleep(0.002)",
          "    time.sleep(60)",
          `    open(${q(marker("execed"))}, "w").close()`,
          `os.execv(${q(realBwrap)}, [${q(realBwrap)}] + args)`,
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
      vi.stubEnv(
        "PATH",
        `${binDir}${path.delimiter}${process.env["PATH"] ?? ""}`,
      );
    };

    /** How many children the fake has forked so far. */
    const forked = (): number =>
      existsSync(marker("children"))
        ? readFileSync(marker("children"), "utf8").trim().split("\n").length
        : 0;

    /** Starts the holder on the fake, and resolves once the fake holds its exec. */
    const holdUnreported = async (forks: Forks) => {
      useFakeBwrap(forks);
      const holder = await spawnSandboxHolder("bwrap()", repo, HOLD_SECONDS);
      const exited = once(holder, "exit");
      await expect
        .poll(() => existsSync(marker("holding")), { timeout: 10_000 })
        .toBe(true);
      expect(privateDirs()).toHaveLength(1);
      return { holder, exited };
    };

    it("removes the private dirs when SIGTERM lands before bwrap has forked the sandbox", async () => {
      const { holder, exited } = await holdUnreported("none");

      holder.kill("SIGTERM");
      await exited;

      expect(existsSync(marker("execed"))).toBe(false);
      expect(fakeProcesses(fake())).toStrictEqual([]);
      expect(privateDirs()).toStrictEqual([]);
    }, 20_000);

    it("kills a sandbox bwrap forked but never reported, then removes the private dirs", async () => {
      const { holder, exited } = await holdUnreported("one");
      const child = Number(readFileSync(marker("holding"), "utf8"));
      expect(fakeProcesses(fake())).toContain(child);

      holder.kill("SIGTERM");
      await exited;

      expect(existsSync(marker("execed"))).toBe(false);
      expect(fakeProcesses(fake())).toStrictEqual([]);
      expect(privateDirs()).toStrictEqual([]);
    }, 20_000);

    it("kills every child of a bwrap still forking when SIGTERM lands, then removes the private dirs", async () => {
      const { holder, exited } = await holdUnreported("many");
      await expect.poll(forked, { timeout: 10_000 }).toBeGreaterThanOrEqual(50);

      holder.kill("SIGTERM");
      await exited;

      expect(existsSync(marker("execed"))).toBe(false);
      expect(fakeProcesses(fake())).toStrictEqual([]);
      expect(privateDirs()).toStrictEqual([]);
    }, 20_000);
  },
);
