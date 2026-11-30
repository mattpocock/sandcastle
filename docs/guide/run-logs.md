# Run logs

Pass `logging` to [`run()`](./run.md#run). Here Sandcastle writes a run log, a log file of the run's progress and the agent's output, and forwards each agent stream event, one piece of that output such as a text chunk or a tool call, to your own code:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

const result = await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  promptFile: ".sandcastle/prompt.md",
  logging: {
    type: "file",
    path: ".sandcastle/logs/my-run.log",
    onAgentStreamEvent: (event) => {
      console.log(event.iteration, event.type);
    },
  },
});

console.log(result.logFilePath); // ".sandcastle/logs/my-run.log"
```

## The `logging` option

- `{ type: "file", path }` is log-to-file mode, where progress goes to the run log instead of the terminal.
- Without `logging`, a run uses log-to-file mode, with its run log under `.sandcastle/logs/`.
- `result.logFilePath` is the run log's path.
- `{ type: "stdout" }` is terminal mode: progress shows in your terminal, with spinners and status messages.

[`LoggingOption`](./run.md#loggingoption) lists what `onAgentStreamEvent` and `verbose` do in each mode.

## Related terms

- [Iteration](./pieces-of-a-run.md#iteration): each agent stream event carries its iteration number
- [Config directory](./pieces-of-a-run.md#config-directory): its `.gitignore` ignores `logs/`
- [`LoggingOption`](./run.md#loggingoption): the `logging` option in full
