# Run Sandcastle without a sandbox

By the end of this page, your agent runs directly on the host, with no sandbox around it. Do this only where the host is already a boundary, as [No-sandbox provider](./kinds-of-sandbox.md#no-sandbox-provider) explains.

This page assumes you know:

- [The pieces of a run](./pieces-of-a-run.md): the agent provider, the sandbox provider and the prompt.
- [No-sandbox provider](./kinds-of-sandbox.md#no-sandbox-provider): what running without a sandbox exposes.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): the env the agent sees.
- [Branch strategy](./where-commits-land.md#branch-strategy): where the agent's commits land.

## 1. Install the agent's CLI on the host

The agent runs on the host, so its CLI must be installed there. There is nothing else to install.

## 2. Give the agent its login

The agent sees your whole shell environment, as [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env) notes. A login already in that environment, such as a CI secret, needs no setup. To add a variable for this run only, set it in the `env` option of [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox):

```typescript
// #region imports
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

const sandbox = noSandbox({
  env: { GH_TOKEN: process.env.CI_GH_TOKEN ?? "" },
});
```

[`NoSandboxOptions`](./sandboxes-no-sandbox.md#nosandboxoptions) lists every option.

## 3. Let the agent keep its own permission checks

[`claudeCode()`](./agent-provider-api.md#claudecode) skips Claude Code's permission prompts by default. With no sandbox, nothing else stands between the agent and your host. Set [`permissionMode`](./agent-provider-api.md#claudecodeoptions) to `"auto"`, and Claude Code approves or denies each tool call itself:

```typescript
// #region imports
import { claudeCode } from "@ai-hero/sandcastle";
// #endregion

const agent = claudeCode("opus", { permissionMode: "auto" });
```

[`ClaudeCodeOptions`](./agent-provider-api.md#claudecodeoptions) lists every value of `permissionMode`.

## 4. Run the agent

Pass [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox) as the `sandbox` option of [`run()`](./run.md#run). With no `branchStrategy`, the run uses the head branch strategy. [`NoSandboxBranchStrategy`](./branch-strategy-types.md#nosandboxbranchstrategy) lists the strategies it accepts:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: noSandbox(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## The complete main file

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

await run({
  agent: claudeCode("opus", { permissionMode: "auto" }),
  sandbox: noSandbox({
    env: { GH_TOKEN: process.env.CI_GH_TOKEN ?? "" },
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent without a sandbox:

- [Claude Code](./guide-claude-code-no-sandbox.md)
- [Codex](./guide-codex-no-sandbox.md)
- [GitHub Copilot CLI](./guide-copilot-no-sandbox.md)
- [Cursor](./guide-cursor-no-sandbox.md)
- [OpenCode](./guide-opencode-no-sandbox.md)
- [Pi](./guide-pi-no-sandbox.md)
- [Mistral Vibe](./guide-vibe-no-sandbox.md)
