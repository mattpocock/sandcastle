import type { Sandbox } from "@ai-hero/sandcastle/v1";
import { claudeCode, createSandbox } from "@ai-hero/sandcastle/v1";
import { daytona } from "@ai-hero/sandcastle/v1/sandboxes/daytona";

/** Claude Code's transcript of a session, read from the sandbox; `null` when it isn't there. */
export const readTranscript = async (
  sandbox: Sandbox,
  sessionId: string,
): Promise<string | null> => {
  // Claude Code writes ~/.claude/projects/<its directory, encoded>/<sessionId>.jsonl.
  const { stdout } = await sandbox.exec({
    command: `ls "$HOME"/.claude/projects/*/${sessionId}.jsonl`,
    allowFailure: true,
  });
  const file = stdout.split("\n")[0] ?? "";
  return file === "" ? null : sandbox.readTextFile({ path: file });
};

const sandbox = await createSandbox({
  provider: daytona(),
  env: { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? "" },
});
const result = await sandbox.session({
  agent: claudeCode("opus"),
  prompt: "Fix the failing test.",
});
const transcript =
  result.sessionId === undefined
    ? null
    : await readTranscript(sandbox, result.sessionId);
await sandbox.close();

console.log(transcript?.split("\n").length);
