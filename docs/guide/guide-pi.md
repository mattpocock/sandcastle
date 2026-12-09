# Run Sandcastle with Pi

By the end of this page, the Pi coding agent runs in your sandbox through [`pi()`](./agent-provider-api.md#pi). It logs in with an Anthropic API key.

## What it assumes

- [Agent provider](./pieces-of-a-run.md#agent-provider): what `agent` in a run is.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how the agent's login reaches the sandbox.
- [Kinds of sandbox](./kinds-of-sandbox.md): where each kind gets the agent's CLI from.
- [Agent session](./sessions-and-structured-output.md#agent-session) and [session resume](./sessions-and-structured-output.md#session-resume): what Sandcastle keeps of the agent's conversation.

## 1. Run init with Pi

Run init from the root of your repo:

```bash
npx @ai-hero/sandcastle init --agent pi
```

Init writes a main file that calls [`pi()`](./agent-provider-api.md#pi) with `anthropic/sonnet`. Pass [`--model`](./cli.md#model) for another model. [`sandcastle init`](./cli.md#sandcastle-init) lists its other questions.

## 2. Install the Pi CLI

The agent runs the Pi CLI. Where it comes from depends on the sandbox provider:

- **Docker or Podman**: the [image](./kinds-of-sandbox.md#image) init writes installs it. Build it when init offers, or pass [`--build-image`](./cli.md#build-image).
- **Bubblewrap, Seatbelt or [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox)**: the agent runs the Pi CLI on your host. Install it on the host:

  ```bash
  npm install -g @earendil-works/pi-coding-agent
  ```

- **An [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider)**: run the install command above in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks).

## 3. Add the login

Copy [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample) to [`.sandcastle/.env`](./config-directory.md#sandcastleenv):

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

Fill in [`ANTHROPIC_API_KEY`](./environment-variables.md#anthropic-api-key) in `.sandcastle/.env`.

## 4. Set the options you need

Pass options to [`pi()`](./agent-provider-api.md#pi) in the main file. [`PiOptions`](./agent-provider-api.md#pioptions) lists each one. `thinking` sets how hard Pi's model thinks before it acts:

```typescript
// #region imports
import { pi } from "@ai-hero/sandcastle";
// #endregion

const agent = pi("anthropic/sonnet", { thinking: "high" });
```

Some models reject Pi's default `thinking`. With Pi 0.73.1, `anthropic/claude-haiku-5-5` fails with a 400 error (`"thinking.type.enabled" is not supported for this model`). Pass `{ thinking: "off" }` for such a model:

```typescript
// #region imports
import { pi } from "@ai-hero/sandcastle";
// #endregion

const agent = pi("anthropic/claude-haiku-5-5", { thinking: "off" });
```

## 5. Resume its sessions

Pi supports [session resume](./sessions-and-structured-output.md#session-resume) and [session fork](./sessions-and-structured-output.md#session-resume). Continue the run's last [agent session](./sessions-and-structured-output.md#agent-session) with `resume()` on the [`RunResult`](./run.md#runresult):

```typescript
// #region imports
import { run, pi } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const plan = await run({
  agent: pi("anthropic/sonnet"),
  sandbox: docker(),
  prompt: "Read the codebase, and plan how to add rate limiting.",
});

await plan.resume?.("Now build the plan, and commit.");
```

The `sessionStorage` option of [`PiOptions`](./agent-provider-api.md#pioptions) moves where agent sessions are kept.

## 6. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

Init names the main file [`main.ts`](./config-directory.md#sandcastlemaints) when your `package.json` has `"type": "module"`.

## The complete main file

```typescript
// #region imports
import { run, pi } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: pi("anthropic/sonnet", { thinking: "high" }),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each sandbox provider

Each page below holds the complete example for Pi with one sandbox provider:

- [Docker](./guide-pi-docker.md)
- [Podman](./guide-pi-podman.md)
- [Bubblewrap](./guide-pi-bwrap.md)
- [Seatbelt](./guide-pi-seatbelt.md)
- [No sandbox](./guide-pi-no-sandbox.md)
- [E2B](./guide-pi-e2b.md)
- [Modal](./guide-pi-modal.md)
- [Fly.io Sprites](./guide-pi-sprites.md)
- [Vercel Sandbox](./guide-pi-vercel.md)
- [Daytona](./guide-pi-daytona.md)
- [Cloudflare Sandboxes](./guide-pi-cloudflare.md)
