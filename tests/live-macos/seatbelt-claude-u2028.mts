// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// stdout lines holding U+2028 and U+2029, streamed out of seatbelt() (#1608).
// JSON allows both characters unescaped, so a JSONL line may hold them; a
// line reader must end lines only at "\n".
//
// In a fresh temp git repo with a committed file holding both characters, in
// a seatbelt() sandbox from createSandbox():
//
// 1. a streamed exec (`onLine`) cats a one-line JSONL file: it must arrive
//    as exactly that one line;
// 2. a real claudeCode() agent is asked to cat a text file holding both
//    characters: every raw stream line must parse as JSON, and at least one
//    must hold U+2028, raw or escaped, so the characters reached the stream.
//    Claude Code escapes them in its own JSON, so step 1 is the one that
//    shows a broken line reader; step 2 guards the whole path.
//
// Exits 0 only if both hold; prints the broken lines otherwise.
//
// Needs `npm run build` first (the package resolves to dist/ by its own
// name), `claude` on the PATH, and CLAUDE_CODE_OAUTH_TOKEN in the env.
// Not part of `npm test`: it spends real agent tokens.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Sandbox } from "@ai-hero/sandcastle";
import { claudeCode, createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";

const MODEL = "claude-haiku-5-5";
const LS = String.fromCodePoint(0x20_28);
const PS = String.fromCodePoint(0x20_29);
const TEXT_FILE = "separators.txt";
const JSONL_FILE = "frame.jsonl";
const FRAME = JSON.stringify({ text: `line${LS}separator${PS}paragraph` });

const token = process.env["CLAUDE_CODE_OAUTH_TOKEN"];
if (token === undefined || token === "") {
  console.error("CLAUDE_CODE_OAUTH_TOKEN isn't set");
  process.exit(1);
}

const repo = await mkdtemp(path.join(tmpdir(), "sandcastle-live-"));
const git = async (...args: string[]): Promise<void> => {
  const child = spawn("git", args, { cwd: repo, stdio: "inherit" });
  await once(child, "close");
  if (child.exitCode !== 0) {
    throw new Error(
      `git ${args.join(" ")} exited with ${String(child.exitCode)}`,
    );
  }
};
await git("init", "-q", "-b", "main");
await git("config", "user.name", "Sandcastle Live Check");
await git("config", "user.email", "live-check@example.com");
await writeFile(
  path.join(repo, TEXT_FILE),
  `alpha${LS}bravo${PS}charlie\n`,
  "utf8",
);
await writeFile(path.join(repo, JSONL_FILE), `${FRAME}\n`, "utf8");
await git("add", TEXT_FILE, JSONL_FILE);
await git("commit", "-q", "-m", "initial");

const failures: string[] = [];
const show = (line: string): string => JSON.stringify(line).slice(0, 1500);

let sandbox: Sandbox;
try {
  sandbox = await createSandbox({
    branch: "live-check",
    sandbox: seatbelt(),
    cwd: repo,
  });
} catch (error) {
  console.error("createSandbox() failed:");
  console.error(error);
  process.exit(1);
}

// 1. No agent: a streamed exec of a known one-line JSONL file.
const streamed: string[] = [];
const cat = await sandbox.exec(`cat ${JSONL_FILE}`, {
  onLine: (line) => {
    streamed.push(line);
  },
});
console.log(
  `1. streamed cat ${JSONL_FILE}: exit ${cat.exitCode}, ${streamed.length} line(s)`,
);
for (const line of streamed) console.log(`   ${show(line)}`);
if (streamed.length !== 1 || streamed[0] !== FRAME) {
  failures.push(
    `streamed exec split one JSONL line into ${streamed.length}: expected ${show(FRAME)}`,
  );
}

// 2. A real agent, whose stream carries the characters back.
const rawLines: string[] = [];
const logFile = path.join(repo, "..", `${path.basename(repo)}.log`);
try {
  await sandbox.run({
    agent: claudeCode(MODEL, { env: { CLAUDE_CODE_OAUTH_TOKEN: token } }),
    logging: {
      type: "file",
      path: logFile,
      onAgentStreamEvent: (event) => {
        if (event.type === "raw") rawLines.push(event.line);
      },
    },
    prompt:
      `Run \`cat ${TEXT_FILE}\` with your Bash tool, then reply with the file's exact contents, ` +
      "character for character. Do nothing else.",
  });
  console.log(`2. sandbox.run() finished with ${rawLines.length} raw line(s)`);
} catch (error) {
  console.error("2. sandbox.run() failed:");
  console.error(error);
  failures.push("sandbox.run() threw");
}
const broken = rawLines.filter((line) => {
  if (line.trim() === "") return false;
  try {
    JSON.parse(line);
    return false;
  } catch {
    return true;
  }
});
for (const line of broken) {
  let reason = "";
  try {
    JSON.parse(line);
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  console.log(`   not JSON (${reason}): ${show(line)}`);
}
if (broken.length > 0) {
  failures.push(`${broken.length} raw agent stream line(s) aren't valid JSON`);
}
const raw = rawLines.some((line) => line.includes(LS));
const escaped = rawLines.some((line) => line.includes(String.raw`\u2028`));
console.log(`   U+2028 raw in the agent stream: ${String(raw)}`);
console.log(`   U+2028 escaped in the agent stream: ${String(escaped)}`);
if (!raw && !escaped) {
  failures.push("no agent stream line holds U+2028, raw or escaped");
  console.log("   Raw agent stream lines:");
  for (const line of rawLines) console.log(`   ${show(line)}`);
}

await sandbox.close();

if (failures.length > 0) {
  console.error(`FAIL:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("OK: lines holding U+2028 and U+2029 arrived whole");
