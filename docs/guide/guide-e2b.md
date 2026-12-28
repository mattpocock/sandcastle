# Run Sandcastle on E2B

By the end of this page, your agent runs in an [E2B](https://e2b.dev) sandbox, a Firecracker microVM in the cloud, and its commits land in your repo. [`e2b()`](./sandboxes-e2b.md#e2b) is the sandbox provider that runs it there.

## What you need

- A repo set up by the [Quick start](./quick-start.md), with a main file and the agent's login in `.sandcastle/.env`.
- [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider): how your repo gets into the sandbox, and how the commits get out.
- An E2B account, and an API key from its dashboard.
- The Node version the E2B SDK needs on the host ([`e2b()`](./sandboxes-e2b.md#e2b)).

## 1. Install the E2B SDK

Install the SDK alongside Sandcastle:

```bash
npm install --save-dev e2b
```

## 2. Set your API key

Set [`E2B_API_KEY`](./environment-variables.md#e2b-api-key) in your shell:

```bash
export E2B_API_KEY=<key>
```

Keep it out of `.sandcastle/.env`. [Environment variables](./environment-variables.md) says why. To pass the key in code instead, set the `apiKey` option of [`E2BOptions`](./sandboxes-e2b.md#e2boptions).

If you use a self-hosted or E2B-compatible endpoint, also set [`E2B_DOMAIN`](./environment-variables.md#e2b-domain) in your shell (or the `domain` option of [`E2BOptions`](./sandboxes-e2b.md#e2boptions)).

## 3. Pick a template with your agent's CLI

E2B's default template has no agent CLI. Pick a template that ships one: `"claude"` for [`claudeCode()`](./agent-provider-api.md#claudecode), or `"codex"` for [`codex()`](./agent-provider-api.md#codex). In your main file, pass the template to [`e2b()`](./sandboxes-e2b.md#e2b). Pass [`e2b()`](./sandboxes-e2b.md#e2b) as the `sandbox` option of [`run()`](./run.md#run):

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: e2b({ template: "claude" }),
  promptFile: "./.sandcastle/prompt.md",
});
```

For any other agent, install its CLI with an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks).

## 4. Set the sandbox's lifetime

E2B kills the sandbox when its lifetime, `timeoutMs`, runs out, even mid-run. Set it above your longest run:

```typescript
// #region imports
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";
// #endregion

const sandbox = e2b({
  template: "claude",
  timeoutMs: 60 * 60 * 1000, // one hour
});
```

[`E2BOptions`](./sandboxes-e2b.md#e2boptions) gives the default, your plan's cap, and every other option.

## 5. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: e2b({
    template: "claude",
    timeoutMs: 60 * 60 * 1000,
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent on E2B:

- [Claude Code](./guide-claude-code-e2b.md)
- [Codex](./guide-codex-e2b.md)
- [GitHub Copilot CLI](./guide-copilot-e2b.md)
- [Cursor](./guide-cursor-e2b.md)
- [OpenCode](./guide-opencode-e2b.md)
- [Pi](./guide-pi-e2b.md)
- [Mistral Vibe](./guide-vibe-e2b.md)
