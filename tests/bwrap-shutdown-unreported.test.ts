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
// holds the holder's exec in that window: for its `sleep` only, it waits
// (forking a child first, in one test) and then execs the real bwrap,
// keeping its PID. The wait itself starts no process.

const BWRAP = NATIVE_PROVIDERS.find((p) => p.name === "bwrap()");
if (BWRAP === undefined) {
  throw new Error("NATIVE_PROVIDERS has no bwrap() entry");
}

const hasPython = (): boolean =>
  spawnSync("python3", ["--version"], { stdio: "ignore" }).status === 0;

/** The holder's command is `sleep <HOLD_SECONDS>`: the fake holds only that exec. */
const HOLD_SECONDS = "61";

/** Whether process `pid` still runs (a zombie has ended). */
const isRunning = (pid: number): boolean => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return !/^[ZX]/u.test(stat.slice(stat.lastIndexOf(")") + 2));
  } catch {
    return false;
  }
};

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
     * Puts the fake bwrap first on PATH. Once it holds the exec it writes
     * `holding`: the PID of the child it forked, or nothing.
     */
    const useFakeBwrap = (forkFirst: boolean): string => {
      const realBwrap = execFileSync("sh", ["-c", "command -v bwrap"], {
        encoding: "utf8",
      }).trim();
      const holding = path.join(binDir, "holding");
      writeFileSync(
        path.join(binDir, "bwrap"),
        [
          "#!/usr/bin/env python3",
          "import os, sys, time",
          "args = sys.argv[1:]",
          `if args and args[-1] == "sleep ${HOLD_SECONDS}":`,
          '    child = ""',
          `    if ${forkFirst ? "True" : "False"}:`,
          "        pid = os.fork()",
          "        if pid == 0:",
          "            time.sleep(60)",
          "            os._exit(0)",
          "        child = str(pid)",
          `    with open(${JSON.stringify(`${holding}.tmp`)}, "w") as f:`,
          "        f.write(child)",
          `    os.rename(${JSON.stringify(`${holding}.tmp`)}, ${JSON.stringify(holding)})`,
          "    time.sleep(5)",
          `os.execv(${JSON.stringify(realBwrap)}, [${JSON.stringify(realBwrap)}] + args)`,
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
      vi.stubEnv(
        "PATH",
        `${binDir}${path.delimiter}${process.env["PATH"] ?? ""}`,
      );
      return holding;
    };

    it("removes the private dirs when SIGTERM lands before bwrap has forked the sandbox", async () => {
      const holding = useFakeBwrap(false);
      const holder = await spawnSandboxHolder("bwrap()", repo, HOLD_SECONDS);
      const exited = once(holder, "exit");
      await expect
        .poll(() => existsSync(holding), { timeout: 10_000 })
        .toBe(true);
      expect(privateDirs()).toHaveLength(1);

      holder.kill("SIGTERM");
      await exited;

      expect(privateDirs()).toStrictEqual([]);
    }, 20_000);

    it("kills a sandbox bwrap forked but never reported, then removes the private dirs", async () => {
      const holding = useFakeBwrap(true);
      const holder = await spawnSandboxHolder("bwrap()", repo, HOLD_SECONDS);
      const exited = once(holder, "exit");
      await expect
        .poll(() => existsSync(holding), { timeout: 10_000 })
        .toBe(true);
      const child = Number(readFileSync(holding, "utf8"));
      expect(isRunning(child)).toBe(true);

      holder.kill("SIGTERM");
      await exited;

      expect(isRunning(child)).toBe(false);
      expect(privateDirs()).toStrictEqual([]);
    }, 20_000);
  },
);
