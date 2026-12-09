# `@ai-hero/sandcastle/sandboxes/modal`

The Modal sandbox provider and its options.

## `modal()`

```ts
// #region imports
import type { IsolatedSandboxProvider } from "@ai-hero/sandcastle";
import type { ModalOptions } from "@ai-hero/sandcastle/sandboxes/modal";
// #endregion
declare function modal(options?: ModalOptions): IsolatedSandboxProvider;
// #region checked against the source
import type { modal as source } from "@ai-hero/sandcastle/sandboxes/modal";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof modal, typeof source>;
// #endregion
```

Returns an [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider) that runs the agent in a [Modal](https://modal.com) sandbox. Pass it as the `sandbox` option of [`run()`](./run.md). It needs the `modal` package installed, and the `modal` package needs Node 22 or later on the host.

- `options`: a [`ModalOptions`](#modaloptions).

Each sandbox is a new Modal sandbox in the Modal App that `appName` names, and the repo lands in `/workspace`. Modal runs every command as root, whatever the image's `USER`. `sudo: true` changes nothing. `modal()` sets `IS_SANDBOX=1` in the env, because Claude Code skips its permission checks as root only when that is set. Closing the sandbox terminates it. Its `sandboxId` is the Modal sandbox id (`sb-…`). Some accounts' sandboxes don't appear in Modal's `sandboxes.list()`, so keep the id to reach the sandbox later.

Creating a sandbox rejects when Modal can't create one, or when `/workspace` can't be created. In the second case the sandbox is terminated first.

[Run Sandcastle on Modal](./guide-modal.md) walks through installing the SDK and logging in.

## `ModalOptions`

```ts
// #region imports
import type { Image } from "modal";
import type { ModalCreateOptions } from "@ai-hero/sandcastle/sandboxes/modal";
// #endregion
interface ModalOptions {
  readonly tokenId?: string;
  readonly tokenSecret?: string;
  readonly environment?: string;
  readonly appName?: string;
  readonly image?: string | Image;
  readonly timeoutMs?: number;
  readonly create?: ModalCreateOptions;
  readonly env?: Record<string, string>;
  readonly maxOutputTailChars?: number;
}
// #region checked against the source
import type { ModalOptions as Source } from "@ai-hero/sandcastle/sandboxes/modal";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<ModalOptions, Source>;
// #endregion
```

The options of [`modal()`](#modal). Every field is optional.

| Option               | Default                                                                                                     | What it does                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tokenId`            | the [`MODAL_TOKEN_ID`](./environment-variables.md#modal-token-id) env var, then `~/.modal.toml`             | The Modal token id.                                                                                                                                                                            |
| `tokenSecret`        | the [`MODAL_TOKEN_SECRET`](./environment-variables.md#modal-token-secret) env var, then `~/.modal.toml`     | The Modal token secret.                                                                                                                                                                        |
| `environment`        | the [`MODAL_ENVIRONMENT`](./environment-variables.md#modal-environment) env var, then the profile's default | The Modal environment to create sandboxes in.                                                                                                                                                  |
| `appName`            | `"sandcastle"`                                                                                              | The Modal App the sandboxes belong to. It is created if it doesn't exist.                                                                                                                      |
| `image`              | `node:24-bookworm` with Claude Code installed                                                               | A registry tag, or a Modal `Image` you built. It needs `sh`, `git` and your agent's CLI, or an `onSandboxReady` hook that installs the CLI. Modal builds the default image once and caches it. |
| `timeoutMs`          | one hour                                                                                                    | The sandbox's lifetime. Modal can't extend it after create. Modal allows up to 24 hours.                                                                                                       |
| `create`             | none                                                                                                        | A [`ModalCreateOptions`](#modalcreateoptions): other params for Modal's `sandboxes.create()`, such as `cpu`, `memoryMiB` and `regions`.                                                        |
| `env`                | none                                                                                                        | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). |
| `maxOutputTailChars` | `65536`                                                                                                     | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.              |

[Run Sandcastle on Modal](./guide-modal.md#2-log-in-to-modal) shows how to log in to Modal.

## `ModalCreateOptions`

```ts
// #region imports
import type { SandboxCreateParams } from "modal";
// #endregion
type ModalCreateOptions = Omit<SandboxCreateParams, "timeoutMs" | "env">;
// #region checked against the source
import type { ModalCreateOptions as Source } from "@ai-hero/sandcastle/sandboxes/modal";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<ModalCreateOptions, Source>;
// #endregion
```

The params of the installed `modal` SDK's `sandboxes.create()`, which the `create` option of [`ModalOptions`](#modaloptions) passes through: `cpu`, `memoryMiB`, `regions`, `blockNetwork` and the rest. It leaves out `env`, which the `env` option sets, and `timeoutMs`, which the `timeoutMs` option sets. [`modal()`](#modal) throws when `create` sets either anyway, and names the option to use. See [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider) for what an isolated sandbox provider is.
