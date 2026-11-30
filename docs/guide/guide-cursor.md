# Run Sandcastle with Cursor

By the end of this page, Cursor's agent runs in your sandbox through [`cursor()`](./agent-provider-api.md#cursor). It logs in with a Cursor API key.

## What it assumes

- [Agent provider](./pieces-of-a-run.md#agent-provider): what `agent` in a run is.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how the agent's login reaches the sandbox.
- [Kinds of sandbox](./kinds-of-sandbox.md): where each kind gets the agent's CLI from.
- [Agent session](./sessions-and-structured-output.md#agent-session) and [session resume](./sessions-and-structured-output.md#session-resume): what Sandcastle keeps of the agent's conversation.

## 1. Run init with Cursor

Run init from the root of your repo:

```bash
npx @ai-hero/sandcastle init --agent cursor
```

Init writes a main file that calls [`cursor()`](./agent-provider-api.md#cursor) with `composer-2`. Pass [`--model`](./cli.md#model) for another model. [`sandcastle init`](./cli.md#sandcastle-init) lists its other questions.

The prompt has a [size limit](./agent-provider-api.md#cursor).

## 2. Install the Cursor CLI

The agent runs Cursor's CLI, `agent`. Where it comes from depends on the sandbox provider:

- **Docker or Podman**: the [image](./kinds-of-sandbox.md#image) init writes installs it. Build it when init offers, or pass [`--build-image`](./cli.md#build-image).
- **Bubblewrap, Seatbelt or [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox)**: the agent runs your host's `agent`. Install it on the host:

  ```bash
  curl https://cursor.com/install -fsS | bash
  ```

- **An [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider)**: run the install command above in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks).

## 3. Add the login

Copy [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample) to [`.sandcastle/.env`](./config-directory.md#sandcastleenv):

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

Fill in [`CURSOR_API_KEY`](./environment-variables.md#cursor-api-key) in `.sandcastle/.env`.

## 4. Resume its sessions

Cursor supports [session resume](./sessions-and-structured-output.md#session-resume). It can't [fork a session](./sessions-and-structured-output.md#session-resume), as [`cursor()`](./agent-provider-api.md#cursor) notes. Continue the run's last [agent session](./sessions-and-structured-output.md#agent-session) with `resume()` on the [`RunResult`](./run.md#runresult):

```typescript
// #region imports
import { run, cursor } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const plan = await run({
  agent: cursor("composer-2"),
  sandbox: docker(),
  prompt: "Read the codebase, and plan how to add rate limiting.",
});

await plan.resume?.("Now build the plan, and commit.");
```

The `sessionStorage` option of [`CursorOptions`](./agent-provider-api.md#cursoroptions) moves where agent sessions are kept.

## 5. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

Init names the main file [`main.ts`](./config-directory.md#sandcastlemaints) when your `package.json` has `"type": "module"`.

## The complete main file

```typescript
// #region imports
import { run, cursor } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: cursor("composer-2"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each sandbox provider

Each page below holds the complete example for Cursor with one sandbox provider:

- [Docker](./guide-cursor-docker.md)
- [Podman](./guide-cursor-podman.md)
- [Bubblewrap](./guide-cursor-bwrap.md)
- [Seatbelt](./guide-cursor-seatbelt.md)
- [No sandbox](./guide-cursor-no-sandbox.md)
- [E2B](./guide-cursor-e2b.md)
- [Modal](./guide-cursor-modal.md)
- [Fly.io Sprites](./guide-cursor-sprites.md)
- [Vercel Sandbox](./guide-cursor-vercel.md)
- [Daytona](./guide-cursor-daytona.md)
