# Prompts

[The pieces of a run](./pieces-of-a-run.md#prompt) gave the agent a fixed prompt. This page covers the prompts that change from run to run.

## Prompt template

A prompt worth keeping grows long. It holds the work to do, the repo's rules and how to commit. A long string in your code is hard to read and hard to edit.

A prompt template is the answer. It is a prompt that Sandcastle reads from the file you name in `promptFile`. Sandcastle fills it in before the agent sees it. Write it in `.sandcastle/prompt.md`:

```markdown
Add a CONTRIBUTING.md that explains how to run the tests.
Follow the style of README.md. Commit it.
```

Then pass its path to [`run()`](./run.md#run):

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```

A prompt from `prompt` is an inline prompt. Sandcastle passes it to the agent exactly as written. The rest of this page applies only to prompt templates. To put a value into an inline prompt, build the string in your code.

## Prompt arguments

Your prompt names the GitHub issue to work on. The issue changes from run to run. A copy of the prompt template per issue soon drifts apart.

A prompt argument is the answer. It is a `{{KEY}}` placeholder in a prompt template, filled in from the `promptArgs` option of [`run()`](./run.md#run). One prompt template then serves every issue:

```markdown
Work on GitHub issue #{{ISSUE_NUMBER}}. Commit your changes.
```

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
  promptArgs: { ISSUE_NUMBER: 42 },
});
```

Sandcastle fills in prompt arguments on the host, before the sandbox starts. [`PromptArgs`](./option-types.md#promptargs) gives the type of each value, and the mistakes that fail a run before the agent starts.

<details>
<summary>How do prompt arguments differ from template arguments?</summary>

The files `sandcastle init` scaffolds also hold `{{KEY}}` placeholders. Some are template arguments. Init fills in a template argument once, as it writes the file, from the choices you made. Sandcastle fills in a prompt argument on every run, from `promptArgs`.

The scaffolded `prompt.md` can hold both. Init replaces the template argument `{{LIST_TASKS_COMMAND}}` with a command that fits your choices, such as `gh issue list`. It leaves the prompt arguments, such as `{{SOURCE_BRANCH}}`, for each run to fill in.

</details>

## Built-in prompt arguments

Your prompt tells the agent to compare its work against your branch. Under the merge-to-head [branch strategy](./where-commits-land.md#branch-strategy), the agent works on a temporary branch. You don't know its name when you call [`run()`](./run.md#run).

Built-in prompt arguments are the answer. They are two prompt arguments that Sandcastle fills in for you, in every prompt template:

| Placeholder         | Value                                                                        |
| ------------------- | ---------------------------------------------------------------------------- |
| `{{SOURCE_BRANCH}}` | The [source branch](./where-commits-land.md#source-branch-and-target-branch) |
| `{{TARGET_BRANCH}}` | The [target branch](./where-commits-land.md#source-branch-and-target-branch) |

Use them without passing them in `promptArgs`:

```markdown
You are on {{SOURCE_BRANCH}}. Run `git diff {{TARGET_BRANCH}}` to see your changes.
```

A key in `promptArgs` can't override a built-in prompt argument: [`PromptArgs`](./option-types.md#promptargs) lists the error.

## Shell expressions

The agent needs context that changes between runs, such as the issue's text or the last few commits. Without it, the agent spends its first turns fetching that context. A prompt argument doesn't fit, because you would fetch the context yourself before each run.

A shell expression is the answer. It is a `` !`command` `` in a prompt template. Sandcastle runs the command inside the sandbox. The command's output takes the place of the shell expression:

```markdown
Work on GitHub issue #{{ISSUE_NUMBER}}:

!`gh issue view {{ISSUE_NUMBER}} --json body -q .body`

Recent commits:

!`git log --oneline -10`
```

Each command runs in the repo inside the sandbox, after the [sandbox hooks](./hooks.md#sandbox-hooks). So it sees what the hooks installed. A prompt's shell expressions run in parallel. They run again at the start of each [iteration](./pieces-of-a-run.md#iteration). Each iteration sees fresh output.

Sandcastle fills in prompt arguments first. So a `{{KEY}}` inside a shell expression, like `{{ISSUE_NUMBER}}` above, is filled in before the command runs.

Inside a shell expression, Sandcastle quotes each value for the shell. So a value always reaches the command as one argument, however many spaces, quotes, `$` signs or newlines it holds. A value the template already wraps in `'…'` or `"…"` is escaped to fit those quotes instead. A plain value (letters, digits and `_ @ + = : , . / -`) goes in bare. Write the whole command in the prompt template: `` !`{{COMMAND}}` `` runs the value as one quoted word, not as a command line. Outside shell expressions, values go in exactly as written.

<details>
<summary>What happens when a shell expression fails?</summary>

A command that exits with a non-zero code fails the run. So does a command that runs for more than 30 seconds. The run fails before that iteration's agent starts. A command that needs longer, such as one that waits out a rate limit, can have it: set `promptExpansionMs` in [`Timeouts`](./run.md#timeouts).

</details>

<details>
<summary>Which commands in a prompt template never run?</summary>

A `` !`command` `` inside an HTML comment (`<!-- … -->`) is not a shell expression. It reaches the agent as written. Use a comment to keep an example, or to switch a command off.

A `` !`command` `` inside a prompt argument's value also reaches the agent as written. Only the prompt template's own shell expressions run. So `promptArgs` can safely carry text you don't control, such as an issue title.

</details>

[Loops, tasks and timeouts](./loops-tasks-and-timeouts.md) and [Sessions and structured output](./sessions-and-structured-output.md) build on this page.
