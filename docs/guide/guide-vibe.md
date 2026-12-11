# Run Sandcastle with Mistral Vibe

By the end of this page, Mistral Vibe runs in your sandbox through [`vibe()`](./agent-provider-api.md#vibe). It logs in with a Mistral API key.

## What it assumes

- [Agent provider](./pieces-of-a-run.md#agent-provider): what `agent` in a run is.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how the agent's login reaches the sandbox.
- [Kinds of sandbox](./kinds-of-sandbox.md): where each kind gets the agent's CLI from.
- [Agent session](./sessions-and-structured-output.md#agent-session) and [session resume](./sessions-and-structured-output.md#session-resume): what Sandcastle keeps of the agent's conversation.

## 1. Run init with Mistral Vibe

Run init from the root of your repo:

```bash
npx @ai-hero/sandcastle init --agent vibe
```

Init writes a main file that calls [`vibe()`](./agent-provider-api.md#vibe) with `mistral-large-4-0`. Pass [`--model`](./cli.md#model) for another model. [`sandcastle init`](./cli.md#sandcastle-init) lists its other questions.

## 2. Install the Mistral Vibe CLI

The agent runs the Mistral Vibe CLI. Where it comes from depends on the sandbox provider:

- **Docker or Podman**: the [image](./kinds-of-sandbox.md#image) init writes installs it. Build it when init offers, or pass [`--build-image`](./cli.md#build-image).
- **Bubblewrap, Seatbelt or [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox)**: the agent runs the Mistral Vibe CLI on your host. Install it on the host with [uv](https://docs.astral.sh/uv/):

  ```bash
  uv tool install mistral-vibe
  ```

- **An [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider)**: install uv, then run the install command above, in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks).

## 3. Add the login

Copy [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample) to [`.sandcastle/.env`](./config-directory.md#sandcastleenv):

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

Fill in [`MISTRAL_API_KEY`](./environment-variables.md#mistral-api-key) in `.sandcastle/.env`. Create a key in the [Mistral console](https://console.mistral.ai).

## 4. Set the options you need

Pass options to [`vibe()`](./agent-provider-api.md#vibe) in the main file. [`VibeOptions`](./agent-provider-api.md#vibeoptions) lists each one. `thinking` sets how hard the model reasons before it acts:

```typescript
// #region imports
import { vibe } from "@ai-hero/sandcastle";
// #endregion

const agent = vibe("mistral-large-4-0", { thinking: "high" });
```

## 5. Resume its sessions

Mistral Vibe supports [session resume](./sessions-and-structured-output.md#session-resume). It can't [fork a session](./sessions-and-structured-output.md#session-resume), as [`vibe()`](./agent-provider-api.md#vibe) notes. Continue the run's last [agent session](./sessions-and-structured-output.md#agent-session) with `resume()` on the [`RunResult`](./run.md#runresult):

```typescript
// #region imports
import { run, vibe } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const plan = await run({
  agent: vibe("mistral-large-4-0"),
  sandbox: docker(),
  prompt: "Read the codebase, and plan how to add rate limiting.",
});

await plan.resume?.("Now build the plan, and commit.");
```

A resumed Vibe session runs its tools in the directory it started in. In Docker or Podman, that is always the sandbox's repo directory. With Bubblewrap, Seatbelt or [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox), it is a directory on your host, so resume with the `head` [branch strategy](./where-commits-land.md#branch-strategy), whose directory is your repo.

The `sessionStorage` option of [`VibeOptions`](./agent-provider-api.md#vibeoptions) moves where agent sessions are kept.

## 6. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

Init names the main file [`main.ts`](./config-directory.md#sandcastlemaints) when your `package.json` has `"type": "module"`.

## The complete main file

```typescript
// #region imports
import { run, vibe } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: vibe("mistral-large-4-0", { thinking: "high" }),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each sandbox provider

Each page below holds the complete example for Mistral Vibe with one sandbox provider:

- [Docker](./guide-vibe-docker.md)
- [Podman](./guide-vibe-podman.md)
- [Bubblewrap](./guide-vibe-bwrap.md)
- [Seatbelt](./guide-vibe-seatbelt.md)
- [No sandbox](./guide-vibe-no-sandbox.md)
- [E2B](./guide-vibe-e2b.md)
- [Modal](./guide-vibe-modal.md)
- [Fly.io Sprites](./guide-vibe-sprites.md)
- [Vercel Sandbox](./guide-vibe-vercel.md)
- [Daytona](./guide-vibe-daytona.md)
- [Cloudflare Sandboxes](./guide-vibe-cloudflare.md)
