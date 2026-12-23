# Keep agent secrets in a password manager

By the end of this page, the agent's login comes from your password manager each time the main file runs, and `.sandcastle/.env` holds no copy of it. The examples use 1Password's `op` CLI and Claude Code's [`CLAUDE_CODE_OAUTH_TOKEN`](./environment-variables.md#claude-code-oauth-token). Any CLI that prints a secret works the same way.

## What it assumes

- [Run Sandcastle with Claude Code](./guide-claude-code.md): a main file that runs [`claudeCode()`](./agent-provider-api.md#claudecode).
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how `.sandcastle/.env` and the `env` options reach the sandbox.
- The `op` CLI, signed in on your host.

## 1. Store the login in 1Password

Make a token on your host with `claude setup-token`, and save it in 1Password. Copy the field's secret reference, such as `op://Private/Claude Code/token`.

## 2. Read the secret in the main file

Read the secret with `op read`, and pass it to the agent through the `env` option of [`claudeCode()`](./agent-provider-api.md#claudecode). Every agent provider takes `env`: [`ClaudeCodeOptions`](./agent-provider-api.md#claudecodeoptions) lists it for Claude Code.

```typescript
// #region imports
import { execFileSync } from "node:child_process";
import { claudeCode } from "@ai-hero/sandcastle";
// #endregion

const token = execFileSync("op", ["read", "op://Private/Claude Code/token"], {
  encoding: "utf8",
}).trim();

const agent = claudeCode("opus", {
  env: { CLAUDE_CODE_OAUTH_TOKEN: token },
});
```

No file on your host holds the secret. Delete the key from `.sandcastle/.env`. A provider's `env` wins over that file anyway ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)).

For another secrets CLI, swap the command and its arguments:

```bash
vault kv get -field=token secret/claude-code
aws secretsmanager get-secret-value --secret-id claude-code --query SecretString --output text
pass show claude-code/token
```

## 3. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

When 1Password is locked, `op` asks you to unlock it before the main file reads the secret.

## Use `op run` instead

`op run` puts secrets in a command's environment, and leaves the main file unchanged. Declare the key in [`.sandcastle/.env`](./config-directory.md#sandcastleenv) with an empty value:

```bash
CLAUDE_CODE_OAUTH_TOKEN=
```

Set the key to its secret reference in your shell, and start the main file through `op run`:

```bash
export CLAUDE_CODE_OAUTH_TOKEN="op://Private/Claude Code/token"
op run -- npx tsx .sandcastle/main.mts
```

`op run` replaces the reference with the secret. The empty key in `.sandcastle/.env` then takes the secret from the main file's environment.

Both halves matter. A key that `.sandcastle/.env` doesn't declare never reaches the sandbox, and a key with a value keeps it, even when your shell sets the same key ([`.sandcastle/.env`](./config-directory.md#sandcastleenv) lists the rules). A leftover token or placeholder in the file beats the secret, and the agent then fails to log in inside the sandbox.

Keep the secret reference out of `.sandcastle/.env`. Sandcastle reads the file itself, so the agent gets the reference text, not the secret.

## The complete main file

```typescript
// #region imports
import { execFileSync } from "node:child_process";
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const token = execFileSync("op", ["read", "op://Private/Claude Code/token"], {
  encoding: "utf8",
}).trim();

await run({
  agent: claudeCode("opus", {
    env: { CLAUDE_CODE_OAUTH_TOKEN: token },
  }),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```
