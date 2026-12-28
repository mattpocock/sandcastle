# `@ai-hero/sandcastle/sandboxes/seatbelt`

The Seatbelt sandbox provider and its options. [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) explains what a native sandbox does.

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

Each `exec` sees the host's toolchain read-only, and can write only the repo or its worktree, the git directories Sandcastle mounts, a private temp directory and a private home. Files Sandcastle copies to or from `/home/agent` land in the private home. Closing the sandbox kills every process an `exec` started, except one that left its process group, then removes both private directories, or leaves them in place if it can't remove them safely. An `exec` with `sudo: true` rejects, because the sandbox has no root. [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) lists what the agent can read and reach. [Containment](./kinds-of-sandbox.md#containment) lists what Seatbelt doesn't hide.

It sets up a few macOS tools for the agent:

- **Xcode tools.** It makes the active developer directory readable, so `/usr/bin/git` and the other Xcode shims work. That directory is `DEVELOPER_DIR` from your shell's environment or `seatbelt({ env })`, else the one `xcode-select` points at, else what `xcode-select -p` prints. When it is inside an `Xcode.app`, the app's whole `Contents` directory is readable, because Xcode's shims run its `xcodebuild`. A `DEVELOPER_DIR` that only [`.sandcastle/.env`](./config-directory.md#sandcastleenv) sets is passed to the agent but not made readable.
- **Claude Code's temp directory.** Claude Code ignores `TMPDIR`, and `/tmp` isn't writable. `seatbelt()` sets `CLAUDE_CODE_TMPDIR` to the private temp directory.
- **Xcode's lookup cache.** The Xcode shims cache their lookups in your user temp directory. `seatbelt()` sets `xcrun_db` to a file in the private temp directory instead.
- **`mktemp`.** macOS's `mktemp` ignores `TMPDIR` too. `seatbelt()` puts a small `mktemp` first on `PATH`, which adds `-p "$TMPDIR"` when a call names neither a directory nor a template, so plain `mktemp`, `mktemp -d` and `mktemp -t foo` work. A script that calls `/usr/bin/mktemp` by its full path skips it, so give that call `-p "$TMPDIR"` yourself.

`seatbelt()` throws:

- when a `mounts` entry's `hostPath` doesn't exist, or its `sandboxPath` differs from its `hostPath`;
- when a `machServices` name isn't valid: see [`SeatbeltOptions`](#seatbeltoptions);
- when `network` is neither `"host"` nor `"none"`;
- when `fsevents` is set to anything other than a boolean;
- [`NativeSandboxUnavailableError`](./errors.md#nativesandboxunavailableerror) when Seatbelt can't run here: on an OS other than macOS, on macOS before 14, or when `sandbox-exec` is missing or fails, as it does inside another Seatbelt sandbox.

It checks Seatbelt once per process, before any worktree exists. It never falls back to running the agent unsandboxed.

## `SeatbeltOptions`

```ts
// #region imports
import type { MountConfig } from "@ai-hero/sandcastle";
// #endregion
interface SeatbeltOptions {
  readonly env?: Record<string, string>;
  readonly fsevents?: boolean;
  readonly machServices?: {
    readonly register?: readonly string[];
    readonly lookup?: readonly string[];
  };
  readonly maxOutputTailChars?: number;
  readonly mounts?: readonly MountConfig[];
  readonly network?: "host" | "none";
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

| Option               | Default  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `env`                | none     | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). Setting `CLAUDE_CODE_TMPDIR` or `xcrun_db` here overrides the value `seatbelt()` sets.                                                                                                                                                                                                                                                                                                                                                                        |
| `fsevents`           | `false`  | `true` lets the sandbox use FSEvents, the macOS service behind folder watching: `fs.watch` on a directory, and the recursive watch mode of test runners, bundlers and dev servers. FSEvents reports changes anywhere under a watched directory, so the sandbox also sees the names of files outside its readable paths, and when they change. It still can't read their contents. [Watch a folder](./guide-seatbelt.md#4-watch-a-folder) shows how those watchers fail without it, and the polling alternative.                                                                                                                                              |
| `machServices`       | none     | Extra Mach services the sandbox may use. `register` lists the services it may register itself, and `lookup` the services it may connect to. A name ending in `*` is a prefix. `seatbelt()` throws on a bare `"*"`, or on a name with quotes, backslashes, parens, semicolons or whitespace. It widens Mach access only, never file or network access, and the profile's container-engine, XPC and git-file denies still win. By default the sandbox may register none, and look up a few system services. [Allow a headless browser's Mach services](./guide-seatbelt.md#3-allow-a-headless-browsers-mach-services) shows the setup headless Chromium needs. |
| `maxOutputTailChars` | `65536`  | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `mounts`             | none     | Extra host paths to make visible, such as a cache or a sibling checkout, each a [`MountConfig`](./option-types.md#mountconfig). Each appears at its own host path, so `sandboxPath` must equal `hostPath` once both resolve. `readonly` defaults to `false`.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `network`            | `"host"` | `"host"` shares your host's network, its localhost included. `"none"` allows no IP traffic at all: no outbound connection, no inbound one and no bound port, not even on localhost. Unix sockets still work. [Containment](./kinds-of-sandbox.md#containment) explains why localhost matters.                                                                                                                                                                                                                                                                                                                                                                |

[Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) lists the paths the sandbox makes visible without `mounts`.
