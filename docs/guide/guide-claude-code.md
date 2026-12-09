# Run Sandcastle with Claude Code

By the end of this page, Claude Code runs in your sandbox through [`claudeCode()`](./agent-provider-api.md#claudecode). It logs in with your Claude subscription or an Anthropic API key.

## What it assumes

- [Agent provider](./pieces-of-a-run.md#agent-provider): what `agent` in a run is.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how the agent's login reaches the sandbox.
- [Kinds of sandbox](./kinds-of-sandbox.md): where each kind gets the agent's CLI from.
- [Agent session](./sessions-and-structured-output.md#agent-session) and [session resume](./sessions-and-structured-output.md#session-resume): what Sandcastle keeps of the agent's conversation.

## 1. Run init with Claude Code

Run init from the root of your repo:

```bash
npx @ai-hero/sandcastle init --agent claude-code
```

Init writes a main file that calls [`claudeCode()`](./agent-provider-api.md#claudecode) with `opus`. Pass [`--model`](./cli.md#model) for another model. [`sandcastle init`](./cli.md#sandcastle-init) lists its other questions.

## 2. Install the Claude Code CLI

The agent runs the `claude` CLI. Where it comes from depends on the sandbox provider:

- **Docker or Podman**: the [image](./kinds-of-sandbox.md#image) init writes installs it. Build it when init offers, or pass [`--build-image`](./cli.md#build-image).
- **Bubblewrap, Seatbelt or [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox)**: the agent runs your host's `claude`. Install it on the host:

  ```bash
  curl -fsSL https://claude.ai/install.sh | bash
  ```

- **An [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider)**: its Guide says where the CLI comes from, such as the `"claude"` template in [Run Sandcastle on E2B](./guide-e2b.md).

## 3. Add the login

Copy [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample) to [`.sandcastle/.env`](./config-directory.md#sandcastleenv):

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

To use your Claude subscription, make a token on your host:

```bash
claude setup-token
```

Paste it into [`CLAUDE_CODE_OAUTH_TOKEN`](./environment-variables.md#claude-code-oauth-token) in `.sandcastle/.env`. To use an API key instead, uncomment [`ANTHROPIC_API_KEY`](./environment-variables.md#anthropic-api-key) and fill it in.

## 4. Set the options you need

Pass options to [`claudeCode()`](./agent-provider-api.md#claudecode) in the main file. [`ClaudeCodeOptions`](./agent-provider-api.md#claudecodeoptions) lists each one. This example sets two:

- `effort` sets how hard Claude Code thinks before it acts.
- `permissionMode` keeps Claude Code's own permission checks. With `"auto"`, Claude Code approves or denies each tool call itself.

```typescript
// #region imports
import { claudeCode } from "@ai-hero/sandcastle";
// #endregion

const agent = claudeCode("opus", {
  effort: "high",
  permissionMode: "auto",
});
```

Set `permissionMode` when nothing else guards your host, such as with [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox).

## 5. Resume its sessions

Claude Code supports [session resume](./sessions-and-structured-output.md#session-resume) and [session fork](./sessions-and-structured-output.md#session-resume). Continue the run's last [agent session](./sessions-and-structured-output.md#agent-session) with `resume()` on the [`RunResult`](./run.md#runresult):

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const plan = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt: "Read the codebase, and plan how to add rate limiting.",
});

await plan.resume?.("Now build the plan, and commit.");
```

The `sessionStorage` option of [`ClaudeCodeOptions`](./agent-provider-api.md#claudecodeoptions) moves where agent sessions are kept.

## 6. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

Init names the main file [`main.ts`](./config-directory.md#sandcastlemaints) when your `package.json` has `"type": "module"`.

## The complete main file

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("opus", {
    effort: "high",
    permissionMode: "auto",
  }),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each sandbox provider

Each page below holds the complete example for Claude Code with one sandbox provider:

- [Docker](./guide-claude-code-docker.md)
- [Podman](./guide-claude-code-podman.md)
- [Bubblewrap](./guide-claude-code-bwrap.md)
- [Seatbelt](./guide-claude-code-seatbelt.md)
- [No sandbox](./guide-claude-code-no-sandbox.md)
- [E2B](./guide-claude-code-e2b.md)
- [Modal](./guide-claude-code-modal.md)
- [Fly.io Sprites](./guide-claude-code-sprites.md)
- [Vercel Sandbox](./guide-claude-code-vercel.md)
- [Daytona](./guide-claude-code-daytona.md)
- [Cloudflare Sandboxes](./guide-claude-code-cloudflare.md)
