# `@ai-hero/sandcastle/sandboxes/seatbelt`

The Seatbelt sandbox provider and its options. [Native sandboxes](./sandbox-providers.md#native-sandboxes-bwrap-and-seatbelt) explains what a native sandbox does.

## `seatbelt()`

```ts
// #region imports
import type { BindMountSandboxProvider } from "@ai-hero/sandcastle";
import type { SeatbeltOptions } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion
declare function seatbelt(options?: SeatbeltOptions): BindMountSandboxProvider;
// #region checked against the source
import type { seatbelt as source } from "@ai-hero/sandcastle/sandboxes/seatbelt";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof seatbelt, typeof source>;
// #endregion
```

Returns a native sandbox provider that runs each `exec` under macOS's `/usr/bin/sandbox-exec`, with a deny-by-default profile. Pass it as the `sandbox` option of [`run()`](./run.md).

- `options`: a [`SeatbeltOptions`](#seatbeltoptions).

Each `exec` sees the host's toolchain read-only, and can write only the repo or its worktree, the git directories Sandcastle mounts, a private temp directory and a private home. Files Sandcastle copies to or from `/home/agent` land in the private home. Closing the sandbox removes both private directories and kills every process an `exec` started, except one that left its process group. An `exec` with `sudo: true` rejects, because the sandbox has no root. [Native sandboxes](./sandbox-providers.md#native-sandboxes-bwrap-and-seatbelt) lists what the agent can read and reach. [Containment](./sandbox-providers.md#containment) lists what Seatbelt doesn't hide.

`seatbelt()` throws:

- when a `mounts` entry's `hostPath` doesn't exist, or its `sandboxPath` differs from its `hostPath`;
- [`NativeSandboxUnavailableError`](./errors.md#nativesandboxunavailableerror) when Seatbelt can't run here: on an OS other than macOS, on macOS before 14, or when `sandbox-exec` is missing or fails, as it does inside another Seatbelt sandbox.

It checks Seatbelt once per process, before any worktree exists. It never falls back to running the agent unsandboxed.

## `SeatbeltOptions`

```ts
// #region imports
import type { MountConfig } from "@ai-hero/sandcastle";
// #endregion
interface SeatbeltOptions {
  readonly env?: Record<string, string>;
  readonly maxOutputTailChars?: number;
  readonly mounts?: readonly MountConfig[];
}
// #region checked against the source
import type { SeatbeltOptions as Source } from "@ai-hero/sandcastle/sandboxes/seatbelt";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<SeatbeltOptions, Source>;
// #endregion
```

The options of [`seatbelt()`](#seatbelt). Every field is optional.

| Option               | Default | What it does                                                                                                                                                                                                                                                                          |
| -------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env`                | none    | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). Setting `CLAUDE_CODE_TMPDIR` or `xcrun_db` here overrides the value `seatbelt()` sets. |
| `maxOutputTailChars` | `65536` | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.                                                                                                     |
| `mounts`             | none    | Extra host paths to make visible, such as a cache or a sibling checkout, each a [`MountConfig`](./option-types.md#mountconfig). Each appears at its own host path, so `sandboxPath` must equal `hostPath` once both resolve. `readonly` defaults to `false`.                          |

[Native sandboxes](./sandbox-providers.md#native-sandboxes-bwrap-and-seatbelt) lists the paths the sandbox makes visible without `mounts`.
