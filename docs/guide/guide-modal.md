# Run Sandcastle on Modal

By the end of this page, your agent runs in a [Modal](https://modal.com) sandbox in the cloud, and its commits land in your repo. [`modal()`](./sandboxes-modal.md#modal) is the sandbox provider that runs it there.

## What you need

- A repo set up by the [Quick start](./quick-start.md), with a main file and the agent's login in `.sandcastle/.env`.
- [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider): how your repo gets into the sandbox, and how the commits get out.
- A Modal account, and Modal's CLI (`pip install modal`) if you log in with it.
- The Node version the Modal SDK needs on the host ([`modal()`](./sandboxes-modal.md#modal)).

## 1. Install the Modal SDK

Install the SDK alongside Sandcastle:

```bash
npm install --save-dev modal
```

## 2. Log in to Modal

The Modal SDK logs in with a Modal token. Create one with Modal's CLI. It saves the token to `~/.modal.toml`:

```bash
modal token new
```

Or create a token in the Modal dashboard, and set [`MODAL_TOKEN_ID`](./environment-variables.md#modal-token-id) and [`MODAL_TOKEN_SECRET`](./environment-variables.md#modal-token-secret) in your shell:

```bash
export MODAL_TOKEN_ID=<id>
export MODAL_TOKEN_SECRET=<secret>
```

Keep them out of `.sandcastle/.env`. [Environment variables](./environment-variables.md) says why. [`ModalOptions`](./sandboxes-modal.md#modaloptions) lists the other ways to pass the token.

## 3. Pick an image with your agent's CLI

Modal has no default image. The image [`modal()`](./sandboxes-modal.md#modal) builds when you pass none has Claude Code installed, so [`claudeCode()`](./agent-provider-api.md#claudecode) works with no `image`. In your main file, pass [`modal()`](./sandboxes-modal.md#modal) as the `sandbox` option of [`run()`](./run.md#run):

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { modal } from "@ai-hero/sandcastle/sandboxes/modal";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: modal(),
  promptFile: "./.sandcastle/prompt.md",
});
```

For any other agent, pass an `image` that meets the `image` row of [`ModalOptions`](./sandboxes-modal.md#modaloptions). Or keep the default image, and install the CLI with an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks).

## 4. Set the sandbox's lifetime

Modal can't extend a sandbox's lifetime once it starts. Set `timeoutMs` above your longest run:

```typescript
// #region imports
import { modal } from "@ai-hero/sandcastle/sandboxes/modal";
// #endregion

const sandbox = modal({
  timeoutMs: 2 * 60 * 60 * 1000, // two hours
});
```

[`ModalOptions`](./sandboxes-modal.md#modaloptions) gives the default, Modal's cap, and every other option, such as the CPU and memory to ask for.

<details>
<summary>How do I stop a sandbox my process lost track of?</summary>

A sandbox from [`createSandbox()`](./create-sandbox.md#createsandbox) has a `sandboxId`. Keep it ([`modal()`](./sandboxes-modal.md#modal) says why). Terminate the sandbox by its id with the Modal SDK:

```typescript
// #region imports
import { ModalClient } from "modal";
// #endregion

const sandboxId = "sb-..."; // the id you kept

const client = new ModalClient();
const sandbox = await client.sandboxes.fromId(sandboxId);
await sandbox.terminate();
```

</details>

## 5. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { modal } from "@ai-hero/sandcastle/sandboxes/modal";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: modal({
    timeoutMs: 2 * 60 * 60 * 1000,
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent on Modal:

- [Claude Code](./guide-claude-code-modal.md)
- [Codex](./guide-codex-modal.md)
- [GitHub Copilot CLI](./guide-copilot-modal.md)
- [Cursor](./guide-cursor-modal.md)
- [OpenCode](./guide-opencode-modal.md)
- [Pi](./guide-pi-modal.md)
- [Mistral Vibe](./guide-vibe-modal.md)
