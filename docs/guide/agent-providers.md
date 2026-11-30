# Agent providers

Sandcastle ships agent providers for Claude Code, Codex, Pi, Copilot, Cursor and OpenCode: [`claudeCode()`](./agent-provider-api.md#claudecode), [`codex()`](./agent-provider-api.md#codex), [`pi()`](./agent-provider-api.md#pi), [`copilot()`](./agent-provider-api.md#copilot), [`cursor()`](./agent-provider-api.md#cursor) and [`opencode()`](./agent-provider-api.md#opencode):

```typescript
import { run, codex } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

await run({
  agent: codex("gpt-5.4", { effort: "high" }),
  sandbox: docker(),
  prompt: "Fix issue #42 in this repo.",
});
```

## Provider `env`

Both **agent providers** and **sandbox providers** accept an `env` option. These environment variables are merged with the `.sandcastle/.env` resolver output at launch time:

```typescript
await run({
  agent: claudeCode("claude-opus-4-8", {
    env: { ANTHROPIC_API_KEY: "sk-ant-..." },
  }),
  sandbox: docker({
    env: { DOCKER_SPECIFIC_VAR: "value" },
  }),
  prompt: "Fix issue #42",
});
```

**Merge rules:**

- Provider env (agent + sandbox) overrides `.sandcastle/.env` resolver output for shared keys
- Agent provider env and sandbox provider env **must not overlap** — if they share any key, `run()` throws an error
- Under `createSandbox()` and `worktree.createSandbox()`, the container starts before any agent is chosen, so each `sandbox.run()` applies its agent's `env` to that run's agent process only. `sandbox.exec()` and hooks don't see it

Environment variables are also resolved automatically from `.sandcastle/.env` and `process.env` — no need to pass them to the API. The required variables depend on the **agent provider** (see `sandcastle init` output for details).

## Related terms

- [Why Sandcastle](./why-sandcastle.md#the-agent): the agent
- [Agent sessions](./agent-sessions.md): `captureSessions`, and which providers resume and fork
- [Sandbox providers](./sandbox-providers.md): the sandbox provider's own `env`, and the native sandbox's logins
- [Quick start](./quick-start.md#2-run-init): choosing an agent during init
- [Agent provider API](./agent-provider-api.md): each factory and its options
- [`run()` reference](./run.md#runoptions): the `agent` option
