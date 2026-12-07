# Run OpenCode with Docker

By the end of this page, OpenCode runs with Docker, through [`opencode()`](./agent-provider-api.md#opencode) and [`docker()`](./sandboxes-docker.md#docker).

## Before you start

- [Run Sandcastle with OpenCode](./guide-opencode.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Docker](./guide-docker.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent opencode --sandbox docker
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs the OpenCode CLI, as [Run Sandcastle with OpenCode](./guide-opencode.md#2-install-the-opencode-cli) shows.

## The complete example

```typescript
// #region imports
import { run, opencode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: opencode("opencode/big-pickle"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```
