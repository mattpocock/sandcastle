// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// a real Claude Code session in v1's seatbelt(), through the public v1 API
// (createSandbox, then sandbox.session). In a fresh git repo in the
// sandbox's working directory, it asks the agent to create one file and
// commit it. Exits 0 only if the session succeeds and that commit exists;
// prints the error otherwise.
//
// Needs `npm run build` first (the package resolves to dist/ by its own
// name, and sessions need the supervisor bundle), `claude`, `node`, `git`
// and `gh` on the PATH, and CLAUDE_CODE_OAUTH_TOKEN in the env.
// Not part of `npm test`: it spends real agent tokens.

import { claudeCode, createSandbox } from "@ai-hero/sandcastle/v1";
import { seatbelt } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";

const MODEL = "claude-haiku-5-5";
const FILE = "hello.txt";

const token = process.env["CLAUDE_CODE_OAUTH_TOKEN"];
if (token === undefined || token === "") {
  console.error("CLAUDE_CODE_OAUTH_TOKEN isn't set");
  process.exit(1);
}

try {
  await using sandbox = await createSandbox({
    provider: seatbelt(),
    env: { CLAUDE_CODE_OAUTH_TOKEN: token },
    timeLimitMinutes: 15,
  });
  await sandbox.exec(
    "git init -q -b main && git config user.name 'Sandcastle Live Check' && git config user.email live-check@example.com && echo '# Live check' > README.md && git add README.md && git commit -q -m initial",
  );
  const result = await sandbox.session({
    agent: claudeCode(MODEL),
    prompt:
      `Create a file named ${FILE} in the current directory containing the single line "hello from seatbelt". ` +
      `Then commit it with git (git add ${FILE} && git commit -m "add ${FILE}"). Do nothing else.`,
  });
  console.log(`session ended: ${result.exitReason}`);
  const files = await sandbox.exec("git diff --name-only HEAD~1 HEAD");
  if (files.stdout.split("\n").includes(FILE)) {
    const head = await sandbox.exec("git log -1 --oneline");
    console.log(`OK: ${head.stdout.trim()} adds ${FILE}`);
  } else {
    const log = await sandbox.exec("git log --oneline");
    console.error(`No commit adds ${FILE}. Commits:\n${log.stdout}`);
    console.error(`Session output tail:\n${result.outputTail}`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error("The v1 seatbelt() session failed:");
  console.error(error);
  process.exitCode = 1;
}
