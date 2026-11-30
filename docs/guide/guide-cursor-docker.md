# Run Cursor with Docker

By the end of this page, Cursor runs with Docker, through [`cursor()`](./agent-provider-api.md#cursor) and [`docker()`](./sandboxes-docker.md#docker).

## Before you start

- [Run Sandcastle with Cursor](./guide-cursor.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Docker](./guide-docker.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent cursor --sandbox docker
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs Cursor's CLI, `agent`, as [Run Sandcastle with Cursor](./guide-cursor.md#2-install-the-cursor-cli) shows.

## The complete example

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
