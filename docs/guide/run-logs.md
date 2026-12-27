# Watching a run

When a run ends, its sandbox goes with it. This page covers how to see what the agent did, during the run and after.

## Run log

A run finishes with no commits. The sandbox is gone, and the agent's replies and tool calls with it. You can't tell whether the agent misread the task or hit an error.

A run log is the answer. It records one run: each [iteration](./pieces-of-a-run.md#iteration)'s progress, the agent's replies, and each tool call the agent makes. Sandcastle writes a run log in log-to-file mode. Log-to-file mode is a run's default display mode. In log-to-file mode, your terminal shows two lines: one that says the run started, and a `tail -f` command that follows the run log as it grows.

By default, the run log goes in [`.sandcastle/logs/`](./config-directory.md#sandcastlelogs), named for the run's branch. To choose its path, pass [`run()`](./run.md#run) a `logging` option of type `file`. The [`RunResult`](./run.md#runresult)'s `logFilePath` holds the path:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const result = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt: "Fix the failing tests, and commit.",
  logging: { type: "file", path: ".sandcastle/logs/fix-tests.log" },
});

console.log(result.logFilePath); // ".sandcastle/logs/fix-tests.log"
```

<details>
<summary>How do I watch a run in my terminal instead?</summary>

Use terminal mode, the other display mode. Progress shows in your terminal, with spinners and status messages. Sandcastle writes no run log, so `logFilePath` is `undefined`. Pass a `logging` option of type `stdout`:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt: "Fix the failing tests, and commit.",
  logging: { type: "stdout" },
});
```

</details>

<details>
<summary>How do I send the agent's output to my own tools?</summary>

Handle each agent stream event. An agent stream event is one item of the agent's output, such as a text chunk or a tool call. In log-to-file mode, pass `onAgentStreamEvent` in `logging`. Sandcastle calls it with each event while the run goes on. Each event carries its iteration number:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt: "Fix the failing tests, and commit.",
  logging: {
    type: "file",
    path: ".sandcastle/logs/fix-tests.log",
    onAgentStreamEvent: (event) => {
      if (event.type === "toolCall") {
        console.log(event.iteration, event.name, event.formattedArgs);
      }
    },
  },
});
```

[`AgentStreamEvent`](./option-types.md#agentstreamevent) lists each kind of event and its fields. [`LoggingOption`](./run.md#loggingoption) lists the rest of the `logging` option, such as `verbose`, and `timestamps`, which starts each line of the run log with a UTC timestamp.

</details>

Next, a [reusable sandbox](./beyond-run.md#reusable-sandbox) keeps one sandbox across several runs.
