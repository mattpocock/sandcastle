# `@ai-hero/sandcastle/sandboxes/bwrap`

The Bubblewrap sandbox provider and its options. [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) explains what a native sandbox does.

## `bwrap()`

```ts
// #region imports
import type { BindMountSandboxProvider } from "@ai-hero/sandcastle";
import type { BwrapOptions } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion
declare function bwrap(options?: BwrapOptions): BindMountSandboxProvider;
// #region checked against the source
import type { bwrap as source } from "@ai-hero/sandcastle/sandboxes/bwrap";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof bwrap, typeof source>;
// #endregion
```

Returns a native sandbox provider that runs each `exec` under Bubblewrap, on Linux and WSL2. Pass it as the `sandbox` option of [`run()`](./run.md).

- `options`: a [`BwrapOptions`](#bwrapoptions).

Each `exec` is a new Bubblewrap process. It sees the host's toolchain read-only, and can write only the repo or its worktree, the git directories Sandcastle mounts, a private `/tmp` and a private home at `/home/agent`. An `exec` resolves once every process it started has gone, even one that left its session. Closing the sandbox kills every process the sandbox started, then removes both private directories once they have all gone. An `exec` with `sudo: true` rejects, because the sandbox has no root. [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) lists what the agent can read and reach.

Under WSL2, the sandbox also hides `/mnt`, `/run/WSL` and `WSL_INTEROP`, so the agent can't run a Windows `.exe`.

`bwrap()` throws:

- when a `mounts` entry's `hostPath` doesn't exist, or its `sandboxPath` differs from its `hostPath`;
- [`NativeSandboxUnavailableError`](./errors.md#nativesandboxunavailableerror) when Bubblewrap can't run here: on an OS other than Linux, when `bwrap` isn't on `PATH`, or when the kernel blocks unprivileged user namespaces. Its `fixCommand` holds the command that fixes it, when there is one.

It checks Bubblewrap once per process, before any worktree exists. It never falls back to running the agent unsandboxed.

## `BwrapOptions`

```ts
// #region imports
import type { MountConfig } from "@ai-hero/sandcastle";
// #endregion
interface BwrapOptions {
  readonly env?: Record<string, string>;
  readonly maxOutputTailChars?: number;
  readonly mounts?: readonly MountConfig[];
}
// #region checked against the source
import type { BwrapOptions as Source } from "@ai-hero/sandcastle/sandboxes/bwrap";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<BwrapOptions, Source>;
// #endregion
```

The options of [`bwrap()`](#bwrap). Every field is optional.

| Option               | Default | What it does                                                                                                                                                                                                                                                 |
| -------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `env`                | none    | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)).                                                               |
| `maxOutputTailChars` | `65536` | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.                                                                            |
| `mounts`             | none    | Extra host paths to make visible, such as a cache or a sibling checkout, each a [`MountConfig`](./option-types.md#mountconfig). Each appears at its own host path, so `sandboxPath` must equal `hostPath` once both resolve. `readonly` defaults to `false`. |

[Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) lists the paths the sandbox makes visible without `mounts`.
