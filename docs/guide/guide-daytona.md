# Run Sandcastle on Daytona

By the end of this page, your agent runs in a [Daytona](https://www.daytona.io) sandbox in the cloud, and its commits land in your repo. [`daytona()`](./sandboxes-daytona.md#daytona) is the sandbox provider that runs it there.

## What you need

- A repo set up by the [Quick start](./quick-start.md), with a main file and the agent's login in `.sandcastle/.env`.
- [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider): how your repo gets into the sandbox, and how the commits get out.
- A Daytona account, and an API key from its dashboard.

## 1. Install the Daytona SDK

Install the SDK alongside Sandcastle:

```bash
npm install --save-dev @daytona/sdk
```

## 2. Set your API key

Set [`DAYTONA_API_KEY`](./environment-variables.md#daytona-api-key) in your shell:

```bash
export DAYTONA_API_KEY=<key>
```

Keep it out of `.sandcastle/.env`. [Environment variables](./environment-variables.md) says why. To pass the key in code instead, set the `apiKey` option of [`DaytonaOptions`](./sandboxes-daytona.md#daytonaoptions). A self-hosted Daytona also needs [`DAYTONA_API_URL`](./environment-variables.md#daytona-api-url).

## 3. Use the default snapshot's agent CLI

Daytona's [default snapshot](https://www.daytona.io/docs/en/snapshots/) ships agent CLIs, `claude` among them. [`claudeCode()`](./agent-provider-api.md#claudecode) needs no setup. In your main file, pass [`daytona()`](./sandboxes-daytona.md#daytona) as the `sandbox` option:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { daytona } from "@ai-hero/sandcastle/sandboxes/daytona";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: daytona(),
  promptFile: "./.sandcastle/prompt.md",
});
```

To start from your own image or snapshot, set the `create` option of [`DaytonaOptions`](./sandboxes-daytona.md#daytonaoptions). For an agent whose CLI the image lacks, install it in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks).

## 4. Delete sandboxes an interrupted run leaves

Sandcastle deletes the sandbox when the run ends. An interrupted run leaves it behind. Daytona stops an idle sandbox, then keeps it until it is deleted. The SDK's `autoDeleteInterval` deletes it that many minutes after it stops. Pass it through [`create`](./sandboxes-daytona.md#daytonaoptions):

```typescript
// #region imports
import { daytona } from "@ai-hero/sandcastle/sandboxes/daytona";
// #endregion

const sandbox = daytona({
  create: { autoDeleteInterval: 60 }, // an hour after it stops
});
```

## 5. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { daytona } from "@ai-hero/sandcastle/sandboxes/daytona";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: daytona({
    create: { autoDeleteInterval: 60 },
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent on Daytona:

- [Claude Code](./guide-claude-code-daytona.md)
- [Codex](./guide-codex-daytona.md)
- [GitHub Copilot CLI](./guide-copilot-daytona.md)
- [Cursor](./guide-cursor-daytona.md)
- [OpenCode](./guide-opencode-daytona.md)
- [Pi](./guide-pi-daytona.md)
- [Mistral Vibe](./guide-vibe-daytona.md)
