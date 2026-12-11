# Run Sandcastle on Vercel Sandbox

By the end of this page, your agent runs in a [Vercel Sandbox](https://vercel.com/docs/vercel-sandbox), a Firecracker microVM in the cloud, and its commits land in your repo. [`vercel()`](./sandboxes-vercel.md#vercel) is the sandbox provider that runs it there.

## What you need

- A repo set up by the [Quick start](./quick-start.md), with a main file and the agent's login in `.sandcastle/.env`.
- [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider): how your repo gets into the sandbox, and how the commits get out.
- A Vercel account with a project for the sandboxes to belong to.

## 1. Install the Vercel Sandbox SDK

Install the SDK alongside Sandcastle:

```bash
npm install --save-dev @vercel/sandbox
```

## 2. Set your access token

Create an access token in your Vercel account settings. Set it in your shell as [`VERCEL_TOKEN`](./environment-variables.md#vercel-token), with the ids of its team and project, [`VERCEL_TEAM_ID`](./environment-variables.md#vercel-team-id) and [`VERCEL_PROJECT_ID`](./environment-variables.md#vercel-project-id):

```bash
export VERCEL_TOKEN=<token>
export VERCEL_TEAM_ID=<team id>
export VERCEL_PROJECT_ID=<project id>
```

Keep them out of `.sandcastle/.env`. [Environment variables](./environment-variables.md) says why. To pass them in code instead, set the `token`, `teamId` and `projectId` options of [`VercelOptions`](./sandboxes-vercel.md#verceloptions).

With no access token, the Vercel SDK logs in with [`VERCEL_OIDC_TOKEN`](./environment-variables.md#vercel-oidc-token) instead. An OIDC token expires within hours. Use an access token for a run you leave alone.

## 3. Use the default image's agent CLI

Vercel's default image ships agent CLIs, `claude` among them. [`claudeCode()`](./agent-provider-api.md#claudecode) needs no setup. In your main file, pass [`vercel()`](./sandboxes-vercel.md#vercel) as the `sandbox` option:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: vercel(),
  promptFile: "./.sandcastle/prompt.md",
});
```

The [`image`](./sandboxes-vercel.md#vercelcreateoptions) option picks another image, such as one your project pushed to the Vercel Container Registry. Other images may ship no agent CLI, so install yours in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks).

## 4. Set the sandbox's lifetime

Vercel stops the sandbox when its [`timeout`](./sandboxes-vercel.md#vercelcreateoptions) runs out, even mid-run. Set it above your longest run:

```typescript
// #region imports
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";
// #endregion

const sandbox = vercel({
  timeout: 45 * 60 * 1000, // 45 minutes, the Hobby plan's cap
});
```

Vercel rejects a `timeout` above your plan's cap, and the run fails before the agent starts. [Vercel's docs](https://vercel.com/docs/vercel-sandbox) give the default and each plan's cap. Sandcastle stops the sandbox when the run ends. An interrupted run leaves it running until its `timeout` stops it.

## 5. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: vercel({
    timeout: 45 * 60 * 1000,
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent on Vercel Sandbox:

- [Claude Code](./guide-claude-code-vercel.md)
- [Codex](./guide-codex-vercel.md)
- [GitHub Copilot CLI](./guide-copilot-vercel.md)
- [Cursor](./guide-cursor-vercel.md)
- [OpenCode](./guide-opencode-vercel.md)
- [Pi](./guide-pi-vercel.md)
- [Mistral Vibe](./guide-vibe-vercel.md)
