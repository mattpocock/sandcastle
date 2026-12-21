# Sessions and structured output

Each [iteration](./pieces-of-a-run.md#iteration) starts in a fresh context. This page covers how to pick up the agent's conversation where it stopped, and how to get an answer back from the agent as data.

## Agent session

An agent spends an iteration reading your code and planning a change. Then the sandbox is gone, and the conversation with it. To ask a follow-up question, you would have to start again.

An agent session is the answer. It is the agent's own record of its conversation, kept in the agent's own format. With a [bind-mount sandbox provider](./kinds-of-sandbox.md#bind-mount-sandbox-provider), Sandcastle captures the agent session after each iteration: it copies the session from the sandbox to the host. With the [no-sandbox provider](./kinds-of-sandbox.md#no-sandbox-provider), the session is already on the host. An [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider)'s sessions stay in the sandbox, so they can't be resumed.

Each iteration's [`IterationResult`](./run.md#iterationresult) holds its session's id, `sessionId`:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const result = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt: "Read the codebase, and plan how to add rate limiting.",
});

console.log(result.iterations[0]?.sessionId); // the agent session's id
```

Every built-in agent provider captures its sessions, unless you pass it `captureSessions: false`. Its `sessionStorage` option, such as on [`ClaudeCodeOptions`](./agent-provider-api.md#claudecodeoptions), sets where they go on the host.

The next heading picks a captured session back up.

## Session resume

The agent has planned the change, and you have read the plan. Now you want it built. A new run would start with no memory of the plan, so the agent would read the codebase again.

Session resume is the answer. It continues an agent session: the agent gets your new prompt, with the whole conversation so far. The session keeps its id, and its record grows.

Call `resume()` on the [`RunResult`](./run.md#runresult), with the next prompt. It runs one more iteration on the run's last agent session. Any option you don't pass carries over from the first run, except `promptArgs` and `output`. `resume` is optional on the type, hence `?.`:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const plan = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt: "Read the codebase, and plan how to add rate limiting.",
});

const build = await plan.resume?.("Now build the plan, and commit.");
```

To resume a session from an earlier run, pass its id to [`run()`](./run.md#run) as `resumeSession`. The run must take one iteration, and the session must be on the host. [`run()`](./run.md#run) lists what else it checks before the sandbox starts.

<details>
<summary>How do I resume a run that failed?</summary>

A run can fail after its agent started a session: the agent hits a usage limit and exits, or goes silent past the [idle timeout](./loops-tasks-and-timeouts.md#idle-timeout). With a bind-mount sandbox provider, Sandcastle then captures the session to the host, as it does after an iteration that succeeds, and puts its id on the error as `sessionId`. Pass it to [`run()`](./run.md#run) as `resumeSession`:

```typescript
// #region imports
import { run, claudeCode, AgentError } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

try {
  await run({
    agent: claudeCode("opus"),
    sandbox: docker(),
    prompt: "Build the plan, and commit.",
  });
} catch (error) {
  if (error instanceof AgentError && error.sessionId !== undefined) {
    await run({
      agent: claudeCode("opus"),
      sandbox: docker(),
      prompt: "Carry on where you stopped.",
      resumeSession: error.sessionId,
      maxIterations: 1,
    });
  }
}
```

[`AgentError`](./errors.md#agenterror) says when `sessionId` is set. The error for an idle timeout, whose `_tag` is `"AgentIdleTimeoutError"`, carries `sessionId` the same way.

</details>

<details>
<summary>How do I start several follow-ups from one session?</summary>

Fork it. A session fork copies the agent session into a new one, with its own id. Each fork continues from the same point. The first session stays as it was. Call `fork()` on the [`RunResult`](./run.md#runresult), as you would `resume()`.

A session fork copies the agent session only. With the default branch strategy, forks that run at once commit to the same branch. So give each fork its own [branch strategy](./where-commits-land.md#branch-strategy) of type `branch`:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const parent = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt: "Read the codebase, and summarise the data model.",
});

const [migration, auth] = await Promise.all([
  parent.fork?.("Review the migration plan.", {
    branchStrategy: { type: "branch", branch: "review/migration" },
  }),
  parent.fork?.("Audit the auth layer.", {
    branchStrategy: { type: "branch", branch: "review/auth" },
  }),
]);
```

[`copilot()`](./agent-provider-api.md#copilot), [`cursor()`](./agent-provider-api.md#cursor) and [`vibe()`](./agent-provider-api.md#vibe) can't fork: `fork()` throws a [`ForkNotSupportedError`](./errors.md#forknotsupportederror).

</details>

Session resume also powers `maxRetries`, under structured output, next.

## Structured output

You ask the agent to review a change and score it. You want the score as a number in your code, to decide whether to merge. The agent's reply is prose, and the [completion signal](./loops-tasks-and-timeouts.md#completion-signal) carries no answer.

Structured output is the answer. It is a JSON answer the agent prints inside an XML tag you choose. Sandcastle finds the tag, parses the JSON, and checks it against an output schema, a [Standard Schema](https://standardschema.dev) validator such as [Zod](https://zod.dev). The checked answer is `result.output`, typed by the schema.

Ask for it with [`Output.object()`](./structured-output-api.md#output) as `output`. Sandcastle doesn't tell the agent about the tag, so the prompt must ask for it:

```typescript
// #region imports
import { run, claudeCode, Output } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { z } from "zod";
// #endregion

const result = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt: `Review the last commit.
Print your review as JSON inside <review> tags: { "summary": string, "score": number }`,
  output: Output.object({
    tag: "review",
    schema: z.object({ summary: z.string(), score: z.number() }),
  }),
});

if (result.output.score >= 8) {
  console.log("Ready to merge:", result.output.summary);
}
```

A run with `output` must take one iteration. When the tag is missing, or its JSON fails to parse or to match the schema, the run throws a [`StructuredOutputError`](./structured-output-api.md#structuredoutputerror). [`Output`](./structured-output-api.md#output) also has `Output.string()`, for an answer that is plain text.

<details>
<summary>What if the agent's answer doesn't match the schema?</summary>

Set `maxRetries` on [`Output.object()`](./structured-output-api.md#output). On a bad answer, Sandcastle resumes the same agent session, and tells the agent what was wrong. It asks the agent to print only a corrected tag, so the agent needn't redo its work:

```typescript
// #region imports
import { run, claudeCode, Output } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { z } from "zod";
// #endregion

const result = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt:
    "Review the last commit. Print { score: number } inside <review> tags.",
  output: Output.object({
    tag: "review",
    schema: z.object({ score: z.number() }),
    maxRetries: 2,
  }),
});
```

To write your own retry, catch the [`StructuredOutputError`](./structured-output-api.md#structuredoutputerror), and pass its `sessionId` to [`run()`](./run.md#run) as `resumeSession`.

</details>

Next, [Watching a run](./run-logs.md) covers how to see what the agent did.
