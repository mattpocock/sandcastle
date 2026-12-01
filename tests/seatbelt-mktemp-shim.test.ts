import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The `mktemp` shim seatbelt() puts first on the sandbox's PATH (#1784).
// Apple's mktemp ignores TMPDIR for its default dir, so the shim adds
// `-p "$TMPDIR"` when the caller names neither a dir nor a template. This
// reads the script from its source file, swaps `/usr/bin/mktemp` for a fake
// that prints the arguments it got, and runs it, so it runs on any POSIX
// host. The real
// mktemp, inside a real Seatbelt sandbox, is covered in seatbelt.test.ts.

const SOURCE = path.resolve(import.meta.dirname, "../src/seatbeltMktemp.ts");

/** The script in src/seatbeltMktemp.ts: its template literal, unescaped. */
const shimScript = (): string => {
  const source = readFileSync(SOURCE, "utf8");
  const start = source.indexOf("MKTEMP_SHIM = `");
  const end = source.indexOf("`;", start);
  if (start === -1 || end === -1) {
    throw new Error("no MKTEMP_SHIM template literal in src/seatbeltMktemp.ts");
  }
  return source
    .slice(start + "MKTEMP_SHIM = `".length, end)
    .replaceAll("\\${", "${");
};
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
      const script = shimScript();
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
      sandboxTmp: string | null = SANDBOX_TMP,
    ): string[] =>
      execFileSync(shim, args, {
        encoding: "utf8",
        env: {
          PATH: "/usr/bin:/bin",
          ...(sandboxTmp === null ? {} : { TMPDIR: sandboxTmp }),
        },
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
      expect(passed(["-d"], null)).toStrictEqual(["-d"]);
    });
  },
);
