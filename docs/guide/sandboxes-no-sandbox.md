# `@ai-hero/sandcastle/sandboxes/no-sandbox`

The no-sandbox provider and its options. [Sandbox provider](./pieces-of-a-run.md#sandbox-provider) explains what a sandbox provider is.

## `noSandbox()`

```ts
// #region imports
import type { NoSandboxProvider } from "@ai-hero/sandcastle";
import type { NoSandboxOptions } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion
declare function noSandbox(options?: NoSandboxOptions): NoSandboxProvider;
// #region checked against the source
import type { noSandbox as source } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof noSandbox, typeof source>;
// #endregion
```

Returns a no-sandbox provider, which runs the agent directly on the host. Pass it as the `sandbox` option of [`run()`](./run.md).

- `options`: a [`NoSandboxOptions`](#nosandboxoptions).

Each `exec` runs in the worktree, or in the repo under the head branch strategy, with the host's environment plus the env Sandcastle resolves. The agent can read and write anything your user can. `sudo: true` changes nothing. It throws nothing.

[Where commits land](./where-commits-land.md) lists the strategies it accepts.

## `NoSandboxOptions`

```ts
interface NoSandboxOptions {
  readonly env?: Record<string, string>;
  readonly maxOutputTailChars?: number;
}
// #region checked against the source
import type { NoSandboxOptions as Source } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<NoSandboxOptions, Source>;
// #endregion
```

The options of [`noSandbox()`](#nosandbox). Every field is optional.

| Option               | Default | What it does                                                                                                                                                                                 |
| -------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env`                | none    | Environment variables for the agent, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). |
| `maxOutputTailChars` | `65536` | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.            |

See [No-sandbox provider](./kinds-of-sandbox.md#no-sandbox-provider) for when to run without a sandbox.
