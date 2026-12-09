# The pieces of a run

[Why Sandcastle](./why-sandcastle.md#run) ends on one call to [`run()`](./run.md#run). The [Quick start](./quick-start.md) runs a main file that makes that call:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```

This page names each piece of that call, and the files that set it up.

## Agent provider

Every agent starts in its own way. Claude Code and Codex take different commands and flags, and print their progress in different formats. Sandcastle can't start one agent the way it starts another.

An agent provider is the answer. It knows how to start one kind of agent and read what that agent prints. You pass one to [`run()`](./run.md#run) as `agent`. [`claudeCode()`](./agent-provider-api.md#claudecode) makes the one for Claude Code, with the model as its first argument.

Here [`codex()`](./agent-provider-api.md#codex) takes the place of [`claudeCode()`](./agent-provider-api.md#claudecode). Nothing else in the call changes:

```typescript
// #region imports
import { run, codex } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: codex("gpt-5.4", { effort: "high" }),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```

Sandcastle ships an agent provider for each agent it supports. [Agent providers](./agent-providers.md) lists them, and the [agent provider API](./agent-provider-api.md) lists each one's options.

## Sandbox provider

A sandbox can be a container on your machine, your OS's own process sandbox, or a VM in the cloud. Each kind starts, runs commands and shuts down in its own way.

A sandbox provider creates and manages one kind of sandbox. You pass it to [`run()`](./run.md#run) as `sandbox`. The main file above passes [`bwrap()`](./sandboxes-bwrap.md#bwrap), which uses Bubblewrap, the process sandbox on Linux. Swap in [`docker()`](./sandboxes-docker.md#docker), and the agent runs in a container instead:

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

Each sandbox provider has its own import path, under `@ai-hero/sandcastle/sandboxes/`. Any agent provider works with any sandbox provider. [Sandbox providers](./sandbox-providers.md) lists them.

## Prompt

No one sits at the keyboard to tell the agent what to do. The agent needs its instructions before it starts.

The prompt is that instruction text. Pass it to [`run()`](./run.md#run) in one of two ways:

- `prompt`: a string in your code.
- `promptFile`: the path to a file that holds it.

Pass exactly one. Given both, or neither, [`run()`](./run.md#run) rejects.

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: bwrap(),
  prompt:
    "Add a CONTRIBUTING.md that explains how to run the tests. Commit it.",
});
```

A prompt from `promptFile` is a [prompt template](./prompts.md#prompt-template): Sandcastle fills it in before the agent sees it.

## Iteration

Some work is too large for one pass of the agent. Its context fills up before the work is done.

An iteration is one invocation of the agent inside the sandbox, from its start to its exit. Each iteration starts with the prompt, in a fresh context. When the agent exits, Sandcastle collects its commits.

`maxIterations` sets how many iterations a run may take. It defaults to `1`. The run's result holds one entry per iteration in `iterations`:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

const result = await run({
  agent: claudeCode("opus"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
  maxIterations: 5,
});

console.log(result.iterations.length); // the iterations the run took
console.log(result.commits); // the commits from every iteration
```

An iteration can also end at a limit you give the agent, such as Claude Code's [`maxTurns`](./agent-provider-api.md#claudecodeoptions). Its commits stay, and the next iteration starts in a fresh context. Each entry's `stopReason` says why its iteration ended ([`IterationResult`](./run.md#iterationresult)).

The agent can end the loop before `maxIterations` with the [completion signal](./loops-tasks-and-timeouts.md#completion-signal). [Loops, tasks and timeouts](./loops-tasks-and-timeouts.md) covers the loop.

## Config directory

Every run needs its main file, its prompt and the agent's login. None of them belong in your source tree.

The config directory is that place: `.sandcastle/`, at the root of your repo. [`sandcastle init`](./cli.md#sandcastle-init) writes it, and the [Quick start](./quick-start.md#2-run-init) shows what it holds. Every file in it is yours to edit. [Config directory](./config-directory.md) lists each file init can write.

[`run()`](./run.md#run) reads [`.sandcastle/.env`](./config-directory.md#sandcastleenv) on its own. It reads every other file only when your code names it. The main file reads [`.sandcastle/prompt.md`](./config-directory.md#sandcastlepromptmd) because it passes that path as `promptFile`. Move the prompt elsewhere, and Sandcastle follows the path you pass.

The config directory holds the login the agent needs, in `.sandcastle/.env`. The next heading covers it.

## Agent logins and env

The agent needs its login, such as an API key or a token. The [sandbox](./why-sandcastle.md#the-sandbox) hides the logins stored on your machine, so the agent can't reach them.

Environment variables carry the login in. Sandcastle reads them from `.sandcastle/.env` in the config directory, and passes them to the agent inside the sandbox:

```bash
CLAUDE_CODE_OAUTH_TOKEN=<your token>
GH_TOKEN=
```

Init writes [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample), with every variable your choices need. [Environment variables](./environment-variables.md) lists each one, such as [`CLAUDE_CODE_OAUTH_TOKEN`](./environment-variables.md#claude-code-oauth-token) and [`GH_TOKEN`](./environment-variables.md#gh-token). The [Quick start](./quick-start.md#3-add-the-agents-login) copies it to `.sandcastle/.env`. The `.gitignore` init writes keeps `.env` out of git.

Sandcastle resolves `.sandcastle/.env` each time a sandbox starts:

- A key with a value passes that value to the agent.
- A key with an empty value takes its value from your shell's environment. A key still empty after that is left out.
- A variable your shell sets reaches the sandbox only when `.sandcastle/.env` declares it, or a provider's `env` passes it.
- A `.env` at the root of your repo is not read.

Every key with a value reaches the sandbox, not only the agent.

Keep a sandbox provider's own cloud keys, such as [`E2B_API_KEY`](./environment-variables.md#e2b-api-key), in your shell, not in this file.

[`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox) is the exception to these rules: it hides nothing, so the agent sees your whole shell environment.

An agent provider and a sandbox provider each take an `env` option too. Use it for a variable that belongs to one run, not to the repo:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("opus", {
    env: { CLAUDE_CODE_MAX_OUTPUT_TOKENS: "32000" },
  }),
  sandbox: docker({
    env: { NODE_ENV: "test" },
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```

The three sources merge into one environment:

- A provider's `env` wins over `.sandcastle/.env` for a key both set.
- The agent provider's `env` and the sandbox provider's `env` must not share a key. If they do, [`run()`](./run.md#run) rejects.

<details>
<summary>Which env does an agent get in a reusable sandbox?</summary>

A reusable sandbox, made with [`createSandbox()`](./create-sandbox.md#createsandbox), starts before any agent is chosen. So each of its runs applies its own agent provider's `env` to that run's agent only. Commands from [`Sandbox.exec()`](./create-sandbox.md#sandbox) and [hooks](./hooks.md) don't see it. A sandbox from `worktree.createSandbox()` works the same way.

</details>

With an agent provider, a sandbox provider, a prompt and a login, you can run any agent in any sandbox. Next, [Kinds of sandbox](./kinds-of-sandbox.md) covers each kind of sandbox, and what it lets the agent reach.
