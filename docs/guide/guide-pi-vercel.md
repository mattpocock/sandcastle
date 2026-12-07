# Run Pi on Vercel Sandbox

By the end of this page, Pi runs on Vercel Sandbox, through [`pi()`](./agent-provider-api.md#pi) and [`vercel()`](./sandboxes-vercel.md#vercel).

## Before you start

- [Run Sandcastle with Pi](./guide-pi.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Vercel Sandbox](./guide-vercel.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the Pi CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Pi](./guide-pi.md#2-install-the-pi-cli).

## The complete example

```typescript
// #region imports
import { run, pi } from "@ai-hero/sandcastle";
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";
// #endregion

await run({
  agent: pi("claude-sonnet-4-6"),
  sandbox: vercel({ timeout: 45 * 60 * 1000 }),
  promptFile: "./.sandcastle/prompt.md",
  hooks: {
    sandbox: {
      onSandboxReady: [
        {
          command: "npm install -g @earendil-works/pi-coding-agent",
          timeoutMs: 300_000,
        },
      ],
    },
  },
});
```
