# Run Codex with Podman

By the end of this page, Codex runs with Podman, through [`codex()`](./agent-provider-api.md#codex) and [`podman()`](./sandboxes-podman.md#podman).

## Before you start

- [Run Sandcastle with Codex](./guide-codex.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Podman](./guide-podman.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent codex --sandbox podman
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs the Codex CLI, as [Run Sandcastle with Codex](./guide-codex.md#2-install-the-codex-cli) shows.

## The complete example

```typescript
// #region imports
import { run, codex } from "@ai-hero/sandcastle";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

await run({
  agent: codex("gpt-5.4"),
  sandbox: podman(),
  promptFile: "./.sandcastle/prompt.md",
});
```
