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

## Related terms

- [Why Sandcastle](./why-sandcastle.md#the-agent): the agent
- [The pieces of a run](./pieces-of-a-run.md#agent-provider): what an agent provider is, and [its `env`](./pieces-of-a-run.md#agent-logins-and-env)
- [Sessions and structured output](./sessions-and-structured-output.md): agent sessions, and resuming them
- [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider): the native sandbox's logins
- [Quick start](./quick-start.md#2-run-init): choosing an agent during init
- [Agent provider API](./agent-provider-api.md): each factory and its options
- [`run()` reference](./run.md#runoptions): the `agent` option
