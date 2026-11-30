# Run Sandcastle with GitHub Copilot CLI

By the end of this page, GitHub Copilot CLI runs in your sandbox through [`copilot()`](./agent-provider-api.md#copilot). It logs in with a GitHub token.

## What it assumes

- [Agent provider](./pieces-of-a-run.md#agent-provider): what `agent` in a run is.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how the agent's login reaches the sandbox.
- [Kinds of sandbox](./kinds-of-sandbox.md): where each kind gets the agent's CLI from.
- [Agent session](./sessions-and-structured-output.md#agent-session) and [session resume](./sessions-and-structured-output.md#session-resume): what Sandcastle keeps of the agent's conversation.

## 1. Run init with GitHub Copilot CLI

Run init from the root of your repo:

```bash
npx @ai-hero/sandcastle init --agent copilot
```

Init writes a main file that calls [`copilot()`](./agent-provider-api.md#copilot) with `claude-sonnet-4.5`. Pass [`--model`](./cli.md#model) for another model. [`sandcastle init`](./cli.md#sandcastle-init) lists its other questions.

## 2. Install the GitHub Copilot CLI

The agent runs the GitHub Copilot CLI. Where it comes from depends on the sandbox provider:

- **Docker or Podman**: the [image](./kinds-of-sandbox.md#image) init writes installs it. Build it when init offers, or pass [`--build-image`](./cli.md#build-image).
- **Bubblewrap, Seatbelt or [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox)**: the agent runs the GitHub Copilot CLI on your host. Install it on the host:

  ```bash
  npm install -g @github/copilot
  ```

- **An [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider)**: run the install command above in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks).

## 3. Add the login

Copy [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample) to [`.sandcastle/.env`](./config-directory.md#sandcastleenv):

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

Fill in [`COPILOT_GITHUB_TOKEN`](./environment-variables.md#copilot-github-token) in `.sandcastle/.env`. When you are logged in with `gh`, this prints a token that works:

```bash
gh auth token
```

## 4. Set the options you need

Pass options to [`copilot()`](./agent-provider-api.md#copilot) in the main file. [`CopilotOptions`](./agent-provider-api.md#copilotoptions) lists each one. `effort` sets how hard Copilot reasons before it acts:

```typescript
// #region imports
import { copilot } from "@ai-hero/sandcastle";
// #endregion

const agent = copilot("claude-sonnet-4.5", { effort: "high" });
```

The prompt has a [size limit](./agent-provider-api.md#copilot).

## 5. Resume its sessions

GitHub Copilot CLI supports [session resume](./sessions-and-structured-output.md#session-resume). It can't [fork a session](./sessions-and-structured-output.md#session-resume), as [`copilot()`](./agent-provider-api.md#copilot) notes. Continue the run's last [agent session](./sessions-and-structured-output.md#agent-session) with `resume()` on the [`RunResult`](./run.md#runresult):

```typescript
// #region imports
import { run, copilot } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const plan = await run({
  agent: copilot("claude-sonnet-4.5"),
  sandbox: docker(),
  prompt: "Read the codebase, and plan how to add rate limiting.",
});

await plan.resume?.("Now build the plan, and commit.");
```

The `sessionStorage` option of [`CopilotOptions`](./agent-provider-api.md#copilotoptions) moves where agent sessions are kept.

## 6. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

Init names the main file [`main.ts`](./config-directory.md#sandcastlemaints) when your `package.json` has `"type": "module"`.

## The complete main file

```typescript
// #region imports
import { run, copilot } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: copilot("claude-sonnet-4.5", { effort: "high" }),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each sandbox provider

Each page below holds the complete example for GitHub Copilot CLI with one sandbox provider:

- [Docker](./guide-copilot-docker.md)
- [Podman](./guide-copilot-podman.md)
- [Bubblewrap](./guide-copilot-bwrap.md)
- [Seatbelt](./guide-copilot-seatbelt.md)
- [No sandbox](./guide-copilot-no-sandbox.md)
- [E2B](./guide-copilot-e2b.md)
- [Modal](./guide-copilot-modal.md)
- [Fly.io Sprites](./guide-copilot-sprites.md)
- [Vercel Sandbox](./guide-copilot-vercel.md)
- [Daytona](./guide-copilot-daytona.md)
