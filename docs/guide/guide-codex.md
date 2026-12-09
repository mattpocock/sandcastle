# Run Sandcastle with Codex

By the end of this page, OpenAI's Codex runs in your sandbox through [`codex()`](./agent-provider-api.md#codex). It logs in with an OpenAI API key.

## What it assumes

- [Agent provider](./pieces-of-a-run.md#agent-provider): what `agent` in a run is.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how the agent's login reaches the sandbox.
- [Kinds of sandbox](./kinds-of-sandbox.md): where each kind gets the agent's CLI from.
- [Agent session](./sessions-and-structured-output.md#agent-session) and [session resume](./sessions-and-structured-output.md#session-resume): what Sandcastle keeps of the agent's conversation.

## 1. Run init with Codex

Run init from the root of your repo:

```bash
npx @ai-hero/sandcastle init --agent codex
```

Init writes a main file that calls [`codex()`](./agent-provider-api.md#codex) with `gpt-5.4`. Pass [`--model`](./cli.md#model) for another model. [`sandcastle init`](./cli.md#sandcastle-init) lists its other questions.

## 2. Install the Codex CLI

The agent runs the Codex CLI. Where it comes from depends on the sandbox provider:

- **Docker or Podman**: the [image](./kinds-of-sandbox.md#image) init writes installs it. Build it when init offers, or pass [`--build-image`](./cli.md#build-image).
- **Bubblewrap, Seatbelt or [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox)**: the agent runs the Codex CLI on your host. Install it on the host:

  ```bash
  npm install -g @openai/codex
  ```

- **An [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider)**: its Guide says where the CLI comes from, such as the `"codex"` template in [Run Sandcastle on E2B](./guide-e2b.md).

## 3. Add the login

Copy [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample) to [`.sandcastle/.env`](./config-directory.md#sandcastleenv):

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

Fill in [`CODEX_API_KEY`](./environment-variables.md#codex-api-key) in `.sandcastle/.env`, with an API key from platform.openai.com.

## 4. Set the options you need

Pass options to [`codex()`](./agent-provider-api.md#codex) in the main file. [`CodexOptions`](./agent-provider-api.md#codexoptions) lists each one. This example sets two:

- `effort` sets how hard Codex reasons before it acts.
- `approvalsReviewer` keeps a check on each action. With `"auto_review"`, Codex's auto-reviewer judges each approval request.

```typescript
// #region imports
import { codex } from "@ai-hero/sandcastle";
// #endregion

const agent = codex("gpt-5.4", {
  effort: "high",
  approvalsReviewer: "auto_review",
});
```

Set `approvalsReviewer` when nothing else guards your host, such as with [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox).

## 5. Resume its sessions

Codex supports [session resume](./sessions-and-structured-output.md#session-resume) and [session fork](./sessions-and-structured-output.md#session-resume). Continue the run's last [agent session](./sessions-and-structured-output.md#agent-session) with `resume()` on the [`RunResult`](./run.md#runresult):

```typescript
// #region imports
import { run, codex } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const plan = await run({
  agent: codex("gpt-5.4"),
  sandbox: docker(),
  prompt: "Read the codebase, and plan how to add rate limiting.",
});

await plan.resume?.("Now build the plan, and commit.");
```

The `sessionStorage` option of [`CodexOptions`](./agent-provider-api.md#codexoptions) moves where agent sessions are kept.

## 6. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

Init names the main file [`main.ts`](./config-directory.md#sandcastlemaints) when your `package.json` has `"type": "module"`.

## The complete main file

```typescript
// #region imports
import { run, codex } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: codex("gpt-5.4", {
    effort: "high",
    approvalsReviewer: "auto_review",
  }),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each sandbox provider

Each page below holds the complete example for Codex with one sandbox provider:

- [Docker](./guide-codex-docker.md)
- [Podman](./guide-codex-podman.md)
- [Bubblewrap](./guide-codex-bwrap.md)
- [Seatbelt](./guide-codex-seatbelt.md)
- [No sandbox](./guide-codex-no-sandbox.md)
- [E2B](./guide-codex-e2b.md)
- [Modal](./guide-codex-modal.md)
- [Fly.io Sprites](./guide-codex-sprites.md)
- [Vercel Sandbox](./guide-codex-vercel.md)
- [Daytona](./guide-codex-daytona.md)
- [Cloudflare Sandboxes](./guide-codex-cloudflare.md)
