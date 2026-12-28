import type { Sandbox } from "@ai-hero/sandcastle";

/**
 * Gets the code into a fresh sandbox, and returns the directory the task
 * runs in. Install your dependencies here too.
 */
export type Setup = (sandbox: Sandbox, repo: string) => Promise<string>;

// Git asks this helper for credentials, and it answers with $GH_TOKEN from
// the sandbox's env when the command runs, so the token is never written to
// disk or into the clone's remote URL.
const CREDENTIAL_HELPER =
  '!f() { echo username=x-access-token; echo "password=$GH_TOKEN"; }; f';

// Installs Claude Code when the image has none. Bake it into your snapshot
// instead, and this is a no-op that saves the start step the install.
const INSTALL_CLAUDE_CODE =
  "command -v claude >/dev/null || npm install --global --silent @anthropic-ai/claude-code";

/**
 * The default setup: install Claude Code if the image lacks it, then clone
 * `repo` into `repo/` with the sandbox's `GH_TOKEN`.
 */
export const cloneRepo: Setup = async (sandbox, repo) => {
  await sandbox.exec(INSTALL_CLAUDE_CODE);
  await sandbox.exec({
    command: `git -c credential.helper='${CREDENTIAL_HELPER}' clone --quiet -- "$REPO" repo`,
    env: { REPO: repo },
  });
  await sandbox.exec({
    command: `git config credential.helper '${CREDENTIAL_HELPER}'`,
    workingDirectory: "repo",
  });
  return "repo";
};
