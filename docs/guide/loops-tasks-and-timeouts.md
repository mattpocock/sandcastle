# Loops, tasks and timeouts

A run can take several [iterations](./pieces-of-a-run.md#iteration). This page covers what each iteration works on, how the loop ends, and what ends an agent that stops making progress.

## Task

You set `maxIterations` to `5`, and each iteration starts with the same prompt. Each iteration also starts in a fresh context. So the third agent doesn't know what the first two did. Without more to go on, it can redo their work.

A task is the answer. It is the piece of work the prompt points the agent at, one per iteration. The prompt says where the work is, how to pick the next piece, and how to mark it done. The next iteration then finds a different task.

Here the tasks are the unchecked items in a `TODO.md`. Write the prompt in `.sandcastle/prompt.md`:

```markdown
Read TODO.md. Your task is the first item that isn't checked.
Do that task only. Then check it off in TODO.md, and commit both changes.
```

Then let the run take one iteration per task:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
  maxIterations: 5,
});
```

Each iteration commits its task and the checked-off item. The next agent reads the updated `TODO.md`, and picks the next task.

## Issue tracker

Your team doesn't keep its work in a `TODO.md`. It keeps it in GitHub Issues. The agent needs that work as its tasks.

An issue tracker is the answer. It is where the agent finds its tasks. The prompt lists the open tasks with a [shell expression](./prompts.md#shell-expressions), so each iteration sees the tasks still open. It also gives the agent the tracker's commands to close a task once it is done:

```markdown
Open issues:

!`gh issue list --state open --json number,title`

Your task is one issue from the list above. Do it, and commit.
Then close it with `gh issue close <number>`.
```

[`sandcastle init`](./cli.md#sandcastle-init) asks you to pick an issue tracker, and writes its commands for you:

| Issue tracker | Where the tasks are                                 |
| ------------- | --------------------------------------------------- |
| GitHub Issues | The repo's open issues, read with `gh`              |
| Beads         | The repo's Beads tasks, read with `bd`              |
| Custom        | A tracker of your own, which you wire up after init |

With GitHub Issues, init lists only the issues labelled `Sandcastle`, unless you turn the label off with [`--create-label`](./cli.md#create-label). [`--issue-tracker`](./cli.md#issue-tracker) covers what else init writes.

<details>
<summary>How do I use a tracker init doesn't list?</summary>

Pick **Custom**. Init then writes placeholders where the tracker's commands go. It also writes [`.sandcastle/SETUP_ISSUE_TRACKER.md`](./config-directory.md#sandcastlesetup-issue-trackermd), a prompt for the coding agent on your host. Run it with that coding agent, as init's next steps show. The coding agent then fills in your tracker's commands. Until then, every run fails on purpose.

</details>

The next heading covers the prompts and main file init writes those commands into.

## Init templates

A loop over an issue tracker needs a prompt that lists, picks and closes tasks. It also needs a main file that runs enough iterations. Writing both from scratch takes a while. A review step after each task takes longer still.

An init template is the answer. It is a main file and its prompts, for one workflow, that [`sandcastle init`](./cli.md#sandcastle-init) scaffolds. Init writes your issue tracker's commands into its prompts. Five init templates are available:

| Init template                  | What it does                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------ |
| `blank`                        | A bare main file and prompt, for your own workflow                             |
| `simple-loop`                  | Picks tasks one by one and closes them                                         |
| `sequential-reviewer`          | Does tasks one by one, with a code review after each                           |
| `parallel-planner`             | Plans tasks that can run in parallel, does each on its own branch, then merges |
| `parallel-planner-with-review` | As `parallel-planner`, with a review on each branch                            |

Pick one when init asks, or pass [`--template`](./cli.md#template):

```bash
npx @ai-hero/sandcastle init --issue-tracker github-issues --template simple-loop
```

Init won't overwrite an existing `.sandcastle/`. To try another init template, remove it and run init again.

Every init template's prompt ends the loop with the completion signal, next.

## Completion signal

You set `maxIterations` to `10`, and the issue tracker holds three tasks. After the third iteration, no task is left. Iterations four to ten still start an agent each, and each spends time and tokens finding nothing to do.

The completion signal is the answer. It is a marker the agent outputs to say no task is left: `<promise>COMPLETE</promise>`. When an iteration's output holds it, the loop stops after that iteration. Sandcastle never adds it to the prompt. So your prompt tells the agent when to output it, as the init templates' prompts do:

```markdown
If no task is left, output <promise>COMPLETE</promise> and stop.
```

The run's [`RunResult`](./run.md#runresult) says whether the signal stopped the loop:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const result = await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
  maxIterations: 10,
});

console.log(result.iterations.length); // 4: three tasks, then the signal
console.log(result.completionSignal); // "<promise>COMPLETE</promise>"
```

`result.completionSignal` is `undefined` when the run took every iteration without the signal. To use your own marker, or several, set `completionSignal` ([`RunOptions`](./run.md#runoptions)).

The completion signal lets you set `maxIterations` high, and leave the run to work through every task.

## Idle timeout

An agent can stop making progress. It waits for an answer nobody will give, or on a command that never returns. With nobody watching, the run would wait forever.

The idle timeout is the answer. It is how long the agent may produce no output before the run fails. Each line of output starts it again. While the agent is silent, Sandcastle prints a warning each minute, such as `Agent idle for 3 minutes`.

A test suite that prints nothing for 15 minutes needs a longer idle timeout. Set it with `idleTimeoutSeconds`. [`RunOptions`](./run.md#runoptions) gives its default.

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
  idleTimeoutSeconds: 1200,
});
```

<details>
<summary>What if the agent outputs the completion signal, then never exits?</summary>

That agent is a hanging process. It has said it is done, but its process stays alive. The cause is a child process it started, such as a `gh` command or an MCP server, that keeps the agent's output open. On the idle timeout alone, the run would fail, though the agent had finished.

So once the completion signal appears, a completion timeout takes over from the idle timeout. Each line of output starts it again. So output that follows the signal, such as token usage, is still captured.

When the completion timeout runs out, the iteration ends successfully. Sandcastle prints a warning that the agent's process was hanging. The result holds the commits and the completion signal, as if the process had exited. A process that exits on its own ends the iteration at once. So a healthy run never waits.

Set it with `completionTimeoutSeconds`. The idle timeout covers the time before the signal. Running out of it fails the run. The completion timeout covers the time after. Running out of it ends the iteration successfully.

</details>

<details>
<summary>How do I cancel a run?</summary>

Pass an `AbortSignal` as `signal`. Aborting it cancels the run, which rejects with the signal's reason. [`RunOptions`](./run.md#runoptions) says what aborting stops, and what it leaves on disk.

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
  maxIterations: 10,
  signal: AbortSignal.timeout(60 * 60 * 1000), // give up after an hour
});
```

</details>

[Sessions and structured output](./sessions-and-structured-output.md) covers what each iteration's agent remembers, and the other way for an agent to report back.
