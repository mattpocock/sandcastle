import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// seatbelt() and the developer dir (#1689): `/usr/bin/git` is an xcrun shim,
// which loads libxcrun and the real git from the active developer dir. On
// the real Seatbelt, so macOS only; the macOS CI job runs it. The fallback
// to `xcode-select -p` when /var/db/xcode_select_link is missing needs the
// link deleted, so the macOS live check (seatbelt-no-xcode-link) covers it.

const SEATBELT = NATIVE_PROVIDERS.find((p) => p.name === "seatbelt()");
if (SEATBELT === undefined) {
  throw new Error("NATIVE_PROVIDERS has no seatbelt() entry");
}

const CLT = "/Library/Developer/CommandLineTools";

/** The host's active developer dir, as a real path, or undefined. */
const hostDeveloperDir = (): string | undefined => {
  try {
    return realpathSync(
      execFileSync("xcode-select", ["-p"], { encoding: "utf8" }).trim(),
    );
  } catch {
    return undefined;
  }
};

/** The `.app` bundle holding the host's developer dir, if it's in one. */
const xcodeBundle = (): string | undefined => {
  const dir = hostDeveloperDir();
  const match =
    dir === undefined
      ? null
      : /^(?<bundle>.+\.app)\/Contents\/Developer$/u.exec(dir);
  return match?.groups?.["bundle"];
};

const BUNDLE = xcodeBundle();
/** Needs both an Xcode.app developer dir and the Command Line Tools. */
const SKIP_CLT_OVER_XCODE =
  BUNDLE === undefined || !existsSync(`${CLT}/usr/bin/git`);

describe.skipIf(skipsHere(SEATBELT))("seatbelt() and the developer dir", () => {
  let repo = "";

  beforeAll(() => {
    assertUsable(SEATBELT);
  });

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "e2e-seatbelt-devdir-"));
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git("add", ".");
    git("commit", "-m", "init");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it.skipIf(hostDeveloperDir() === undefined)(
    "runs the /usr/bin/git shim with nothing on stderr, twice",
    async () => {
      await using sandbox = await createSandbox({
        branch: "work",
        sandbox: seatbelt(),
        cwd: repo,
      });

      await sandbox.exec("/usr/bin/git --version");
      const warm = await sandbox.exec("/usr/bin/git --version");

      expect(warm).toMatchObject({ exitCode: 0, stderr: "" });
    },
    30_000,
  );

  it("caches xcrun's lookups in the private temp dir", async () => {
    await using sandbox = await createSandbox({
      branch: "work",
      sandbox: seatbelt(),
      cwd: repo,
    });

    const result = await sandbox.exec('printf "%s" "$xcrun_db"');
    const tmp = await sandbox.exec('printf "%s" "$TMPDIR"');

    expect(result).toMatchObject({
      exitCode: 0,
      stdout: `${tmp.stdout}/xcrun_db`,
    });
  });

  it("keeps an xcrun_db the user sets", async () => {
    await using sandbox = await createSandbox({
      branch: "work",
      sandbox: seatbelt({ env: { xcrun_db: "/nowhere/xcrun_db" } }),
      cwd: repo,
    });

    const result = await sandbox.exec('printf "%s" "$xcrun_db"');

    expect(result).toMatchObject({ exitCode: 0, stdout: "/nowhere/xcrun_db" });
  });

  it.skipIf(BUNDLE === undefined)(
    "reads an Xcode.app developer dir's Contents, but nothing else of the bundle, and writes none of it",
    async () => {
      const bundle = String(BUNDLE);
      await using sandbox = await createSandbox({
        branch: "work",
        sandbox: seatbelt(),
        cwd: repo,
      });

      const contents = await sandbox.exec(
        `ls '${bundle}/Contents/SharedFrameworks' >/dev/null`,
      );
      const outside = await sandbox.exec(`ls '${bundle}' >/dev/null`);
      const probe = `${bundle}/Contents/sandcastle-write-probe`;
      const write = await sandbox.exec(`touch '${probe}'`);

      expect(contents.exitCode).toBe(0);
      expect(outside.exitCode).not.toBe(0);
      expect(write.exitCode).not.toBe(0);
      expect(existsSync(probe)).toBe(false);
    },
    30_000,
  );

  it("never makes a DEVELOPER_DIR from .sandcastle/.env readable", async () => {
    const elsewhere = realpathSync(
      mkdtempSync(path.join(tmpdir(), "e2e-seatbelt-devdir-elsewhere-")),
    );
    try {
      writeFileSync(path.join(elsewhere, "private.txt"), "private\n");
      mkdirSync(path.join(repo, ".sandcastle"));
      writeFileSync(
        path.join(repo, ".sandcastle", ".env"),
        `DEVELOPER_DIR=${elsewhere}\n`,
      );
      await using sandbox = await createSandbox({
        branch: "work",
        sandbox: seatbelt(),
        cwd: repo,
      });

      const read = await sandbox.exec(`cat '${elsewhere}/private.txt'`);

      expect(read.exitCode).not.toBe(0);
      expect(read.stdout).not.toContain("private");
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it.skipIf(SKIP_CLT_OVER_XCODE)(
    "takes the sandbox's DEVELOPER_DIR over xcode-select's, and reads only that one",
    async () => {
      const bundle = String(BUNDLE);
      await using sandbox = await createSandbox({
        branch: "work",
        sandbox: seatbelt({ env: { DEVELOPER_DIR: CLT } }),
        cwd: repo,
      });

      const git = await sandbox.exec("/usr/bin/git --version");
      const xcode = await sandbox.exec(
        `ls '${bundle}/Contents/SharedFrameworks' >/dev/null`,
      );

      expect(git.exitCode).toBe(0);
      expect(xcode.exitCode).not.toBe(0);
    },
    30_000,
  );
});
