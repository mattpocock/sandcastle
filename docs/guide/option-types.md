# Option types

The types of the options that several functions share: prompt arguments, hooks, mounts, and the agent stream events that log-to-file mode passes to `onAgentStreamEvent`.

## `PromptArgs`

```ts
type PromptArgs = Record<string, string | number | boolean>;

// #region check
import type { PromptArgs as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<PromptArgs, Source> = true;
// #endregion
```

The type of the `promptArgs` option: each key fills the `{{KEY}}` placeholders of a prompt template with its value. The run fails before the agent starts when:

- `promptArgs` is passed with an inline `prompt`, which gets no substitution;
- a key is `SOURCE_BRANCH` or `TARGET_BRANCH`, the built-in prompt arguments;
- the prompt template has a `{{KEY}}` with no matching key.

A key the prompt template doesn't use logs a warning.

Learn: [Prompt arguments](./prompts.md#prompt-arguments).

## `SandboxHooks`

```ts
interface SandboxHooks {
  readonly host?: {
    readonly onWorktreeReady?: readonly {
      readonly command: string;
      readonly timeoutMs?: number;
    }[];
    readonly onSandboxReady?: readonly {
      readonly command: string;
      readonly timeoutMs?: number;
    }[];
  };
  readonly sandbox?: {
    readonly onSandboxReady?: readonly {
      readonly command: string;
      readonly sudo?: boolean;
      readonly timeoutMs?: number;
    }[];
  };
}

// #region check
import type { SandboxHooks as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<SandboxHooks, Source> = true;
// #endregion
```

The type of the `hooks` option on `run()`, `createSandbox()`, `createWorktree()` and the worktree's methods. `host` holds host hooks, and `sandbox` holds sandbox hooks. Each hook is a shell command.

- `command`: the shell command to run. [Hooks](./hooks.md) says when, and in which directory, each hook runs it.
- `timeoutMs`: how long the command may run before it fails. It defaults to 60 000 (60 s).
- `sudo` (sandbox hooks only): `true` runs the command as root. A native sandbox provider rejects it: see [Sandbox hooks](./hooks.md#sandbox-hooks).

A hook that exits non-zero, or times out, fails the run's setup. Aborting the run's `signal` cancels the hooks still running.

Learn: [Host hooks](./hooks.md#host-hooks), [Sandbox hooks](./hooks.md#sandbox-hooks).

## `MountConfig`

```ts
interface MountConfig {
  readonly hostPath: string;
  readonly sandboxPath: string;
  readonly readonly?: boolean;
}

// #region check
import type { MountConfig as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<MountConfig, Source> = true;
// #endregion
```

One entry of the `mounts` option on `docker()`, `podman()`, `bwrap()` and `seatbelt()`: a host path to mount into the sandbox.

- `hostPath`: the path on the host. It may be absolute, start with `~`, or be relative to the current directory. It must exist.
- `sandboxPath`: the path inside the sandbox. It may be absolute, start with `~` (the sandbox's home), or be relative to the sandbox's repo directory. Under `bwrap()` and `seatbelt()` it must equal `hostPath` once both resolve, and a tilde there expands to your home directory, so `{ hostPath: "~/.cache", sandboxPath: "~/.cache" }` mounts `~/.cache` at itself.
- `readonly`: `true` mounts the path read-only. It defaults to `false`.

Creating the provider throws when:

- a `hostPath` doesn't exist;
- a native provider's `sandboxPath` differs from its `hostPath`;
- under `docker()` or `podman()`, a mounted file's parent directory in the sandbox is outside the sandbox's home.

Learn: [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider), whose example passes `mounts`.

## `AgentStreamEvent`

```ts
type AgentStreamEvent =
  | {
      readonly type: "text";
      readonly message: string;
      readonly iteration: number;
      readonly timestamp: Date;
    }
  | {
      readonly type: "toolCall";
      readonly name: string;
      readonly formattedArgs: string;
      readonly iteration: number;
      readonly timestamp: Date;
    }
  | {
      readonly type: "raw";
      readonly line: string;
      readonly iteration: number;
      readonly timestamp: Date;
    };

// #region check
import type { AgentStreamEvent as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<AgentStreamEvent, Source> = true;
// #endregion
```

One agent stream event: what the `onAgentStreamEvent` callback of a log-to-file `logging` option receives. `type` tells the three kinds apart.

- `"text"`: a piece of the agent's reply, in `message`.
- `"toolCall"`: a tool call, with the tool's `name` and its arguments formatted for display in `formattedArgs`.
- `"raw"`: one stdout line from the agent, in `line`, before any parsing. It includes lines the agent provider's parser drops.

Every event carries the `iteration` it came from, counted from 1, and the `timestamp` it was emitted at.

Learn: [Run log](./run-logs.md#run-log).
