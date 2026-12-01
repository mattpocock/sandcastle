import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The `mktemp` shim seatbelt() puts first on the sandbox's PATH (#1784).
// Apple's mktemp ignores TMPDIR for its default dir, so the shim adds
// `-p "$TMPDIR"` when the caller names neither a dir nor a template. This
// runs the shipped script with `/usr/bin/mktemp` swapped for a fake that
// prints the arguments it got, so it runs on any POSIX host. The real
// mktemp, inside a real Seatbelt sandbox, is covered in seatbelt.test.ts.

const SHIM = path.resolve(import.meta.dirname, "../src/seatbeltMktemp.sh");
const SANDBOX_TMP = "/sandbox/private/tmp";

describe.skipIf(process.platform === "win32")(
  "seatbelt()'s mktemp shim",
  () => {
    let dir = "";
    let shim = "";

    beforeAll(() => {
      dir = mkdtempSync(path.join(tmpdir(), "seatbelt-mktemp-shim-"));
      const fake = path.join(dir, "real-mktemp");
      writeFileSync(fake, "#!/bin/sh\nprintf '%s\\n' \"$@\"\n", {
        mode: 0o755,
      });
      const script = readFileSync(SHIM, "utf8");
      expect(script).toContain("/usr/bin/mktemp");
      shim = path.join(dir, "mktemp");
      writeFileSync(shim, script.replaceAll("/usr/bin/mktemp", fake), {
        mode: 0o755,
      });
    });

    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    /** The arguments the real mktemp gets when the shim runs with `args`. */
    const passed = (
      args: readonly string[],
      env: Record<string, string> = { TMPDIR: SANDBOX_TMP },
    ): string[] =>
      execFileSync(shim, args, {
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", ...env },
      })
        .split("\n")
        .slice(0, -1);

    it.each([
      [[]],
      [["-d"]],
      [["-q"]],
      [["-u"]],
      [["-t", "foo"]],
      [["-q", "-t", "foo"]],
      [["-tfoo"]],
      [["-dt", "foo"]],
      [["-t", "-p"]],
      [["--directory"]],
      [["--quiet"]],
      [["--dry-run"]],
      [["-d", "--"]],
    ])("adds -p $TMPDIR when %j names no dir and no template", (args) => {
      expect(passed(args)).toStrictEqual(["-p", SANDBOX_TMP, ...args]);
    });

    it.each([
      [["-p", "/elsewhere"]],
      [["-p/elsewhere"]],
      [["-dp", "/elsewhere"]],
      [["-p", "/elsewhere", "-t", "foo"]],
      [["-t", "foo", "-p", "/elsewhere"]],
      [["--tmpdir"]],
      [["--tmpdir=/elsewhere"]],
      [["rel.XXXXXX"]],
      [["-d", "rel.XXXXXX"]],
      [["/abs/dir/file.XXXXXX"]],
      [["-t", "foo", "rel.XXXXXX"]],
      [["--", "-dash.XXXXXX"]],
    ])("passes %j to the real mktemp unchanged", (args) => {
      expect(passed(args)).toStrictEqual(args);
    });

    it("passes the arguments unchanged when TMPDIR isn't set", () => {
      expect(passed(["-d"], {})).toStrictEqual(["-d"]);
    });
  },
);
