# Run Sandcastle with OpenCode

By the end of this page, OpenCode runs in your sandbox through [`opencode()`](./agent-provider-api.md#opencode). It logs in with an OpenCode API key.

## What it assumes

- [Agent provider](./pieces-of-a-run.md#agent-provider): what `agent` in a run is.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how the agent's login reaches the sandbox.
- [Kinds of sandbox](./kinds-of-sandbox.md): where each kind gets the agent's CLI from.
- [Agent session](./sessions-and-structured-output.md#agent-session) and [session resume](./sessions-and-structured-output.md#session-resume): what Sandcastle keeps of the agent's conversation.

## 1. Run init with OpenCode

Run init from the root of your repo:

```bash
npx @ai-hero/sandcastle init --agent opencode
```

Init writes a main file that calls [`opencode()`](./agent-provider-api.md#opencode) with `opencode/big-pickle`. Pass [`--model`](./cli.md#model) for another model. [`sandcastle init`](./cli.md#sandcastle-init) lists its other questions.

## 2. Install the OpenCode CLI

The agent runs the OpenCode CLI. Where it comes from depends on the sandbox provider:

- **Docker or Podman**: the [image](./kinds-of-sandbox.md#image) init writes installs it. Build it when init offers, or pass [`--build-image`](./cli.md#build-image).
- **Bubblewrap, Seatbelt or [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox)**: the agent runs the OpenCode CLI on your host. Install it on the host:

  ```bash
  npm install -g opencode-ai@latest
  ```

- **An [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider)**: run the install command above in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks).

## 3. Add the login

Copy [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample) to [`.sandcastle/.env`](./config-directory.md#sandcastleenv):

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

Fill in [`OPENCODE_API_KEY`](./environment-variables.md#opencode-api-key) in `.sandcastle/.env`.

## 4. Set the options you need

Pass options to [`opencode()`](./agent-provider-api.md#opencode) in the main file. [`OpenCodeOptions`](./agent-provider-api.md#opencodeoptions) lists each one. This example sets two:

- `variant` sets the model's reasoning effort.
- `agent` picks the mode OpenCode runs in, such as `"build"`.

```typescript
// #region imports
import { opencode } from "@ai-hero/sandcastle";
// #endregion

const agent = opencode("opencode/big-pickle", {
  variant: "high",
  agent: "build",
});
```

## 5. Resume its sessions

OpenCode supports [session resume](./sessions-and-structured-output.md#session-resume) and [session fork](./sessions-and-structured-output.md#session-resume). Continue the run's last [agent session](./sessions-and-structured-output.md#agent-session) with `resume()` on the [`RunResult`](./run.md#runresult):

```typescript
// #region imports
import { run, opencode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const plan = await run({
  agent: opencode("opencode/big-pickle"),
  sandbox: docker(),
  prompt: "Read the codebase, and plan how to add rate limiting.",
});

await plan.resume?.("Now build the plan, and commit.");
```

The `sessionStorage` option of [`OpenCodeOptions`](./agent-provider-api.md#opencodeoptions) moves where agent sessions are kept.

## 6. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

Init names the main file [`main.ts`](./config-directory.md#sandcastlemaints) when your `package.json` has `"type": "module"`.

## The complete main file

```typescript
// #region imports
import { run, opencode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: opencode("opencode/big-pickle", {
    variant: "high",
    agent: "build",
  }),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each sandbox provider

Each page below holds the complete example for OpenCode with one sandbox provider:

- [Docker](./guide-opencode-docker.md)
- [Podman](./guide-opencode-podman.md)
- [Bubblewrap](./guide-opencode-bwrap.md)
- [Seatbelt](./guide-opencode-seatbelt.md)
- [No sandbox](./guide-opencode-no-sandbox.md)
- [E2B](./guide-opencode-e2b.md)
- [Modal](./guide-opencode-modal.md)
- [Fly.io Sprites](./guide-opencode-sprites.md)
- [Vercel Sandbox](./guide-opencode-vercel.md)
- [Daytona](./guide-opencode-daytona.md)
- [Cloudflare Sandboxes](./guide-opencode-cloudflare.md)
