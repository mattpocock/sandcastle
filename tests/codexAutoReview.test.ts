import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codex } from "@ai-hero/sandcastle";

// `codex({ approvalsReviewer: "auto_review" })` must build a command that
// `codex exec`, `codex exec resume` and `codex exec fork` all parse. Since
// Codex 0.145, `-a` is a top-level `codex` option that `exec` rejects, and
// `exec resume`/`exec fork` reject `-s` too; `-c key=value` works on all
// three. Each command runs through a real POSIX shell against a fake `codex`
// that prints the argv it received. The fake is a shebang script, so these
// don't run on Windows.

const ARGV_PRINTER = `#!/usr/bin/env node
process.stdout.write(JSON.stringify(process.argv.slice(2)));
`;

const SESSION = "0b6c1f0e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";

let binDir = "";

beforeAll(() => {
  binDir = mkdtempSync(path.join(tmpdir(), "codex-auto-review-"));
  const file = path.join(binDir, "codex");
  writeFileSync(file, ARGV_PRINTER);
  chmodSync(file, 0o755);
});

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true });
});

const argvFor = (resumeSession?: string, forkSession?: boolean): string[] => {
  const { command, stdin } = codex("gpt-5.4", {
    approvalsReviewer: "auto_review",
  }).buildPrintCommand({
    prompt: "Fix the bug.",
    dangerouslySkipPermissions: true,
    resumeSession,
    forkSession,
  });
  const result = spawnSync("sh", ["-c", command], {
    input: stdin ?? "",
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
  });
  const parsed: unknown = JSON.parse(result.stdout);
  if (!Array.isArray(parsed)) {
    throw new TypeError(`unexpected printer output: ${result.stdout}`);
  }
  return parsed.map(String);
};

/** The values passed with `-c`, in order. */
const configOverrides = (argv: readonly string[]): string[] =>
  argv.flatMap((arg, i) => (arg === "-c" ? [argv[i + 1] ?? ""] : []));

interface Verb {
  readonly label: string;
  readonly resumeSession?: string;
  readonly forkSession?: boolean;
  readonly prefix: readonly string[];
}

const VERBS: readonly Verb[] = [
  { label: "codex exec", prefix: ["exec"] },
  {
    label: "codex exec resume",
    resumeSession: SESSION,
    prefix: ["exec", "resume", SESSION],
  },
  {
    label: "codex exec fork",
    resumeSession: SESSION,
    forkSession: true,
    prefix: ["exec", "fork", SESSION],
  },
];

describe.skipIf(process.platform === "win32")(
  'codex approvalsReviewer: "auto_review"',
  () => {
    it.each(VERBS)(
      "$label: sets approval policy and sandbox through -c, which every exec verb accepts",
      ({ resumeSession, forkSession, prefix }) => {
        const argv = argvFor(resumeSession, forkSession);
        expect(argv.slice(0, prefix.length)).toStrictEqual(prefix);
        expect(configOverrides(argv)).toStrictEqual([
          'approval_policy="on-request"',
          'sandbox_mode="danger-full-access"',
          'approvals_reviewer="auto_review"',
        ]);
      },
    );

    it.each(VERBS)(
      "$label: passes no -a or -s, which codex exec rejects",
      ({ resumeSession, forkSession }) => {
        const argv = argvFor(resumeSession, forkSession);
        expect(argv).not.toContain("-a");
        expect(argv).not.toContain("--ask-for-approval");
        expect(argv).not.toContain("-s");
        expect(argv).not.toContain("--sandbox");
        expect(argv).not.toContain(
          "--dangerously-bypass-approvals-and-sandbox",
        );
      },
    );
  },
);
