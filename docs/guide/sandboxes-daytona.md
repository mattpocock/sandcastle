# `@ai-hero/sandcastle/sandboxes/daytona`

The Daytona sandbox provider and its options. [Sandbox provider](./pieces-of-a-run.md#sandbox-provider) explains what a sandbox provider is.

## `daytona()`

```ts
// #region imports
import type { IsolatedSandboxProvider } from "@ai-hero/sandcastle";
import type { DaytonaOptions } from "@ai-hero/sandcastle/sandboxes/daytona";
// #endregion
declare function daytona(options?: DaytonaOptions): IsolatedSandboxProvider;
// #region checked against the source
import type { daytona as source } from "@ai-hero/sandcastle/sandboxes/daytona";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof daytona, typeof source>;
// #endregion
```

Returns an isolated sandbox provider that runs the agent in a [Daytona](https://www.daytona.io) sandbox. Pass it as the `sandbox` option of [`run()`](./run.md). It needs the `@daytona/sdk` package installed.

- `options`: a [`DaytonaOptions`](#daytonaoptions).

Each sandbox is a new Daytona sandbox, and the repo lands in `workspace` under the sandbox's work directory: `/home/daytona/workspace` on Daytona's default snapshot. An `exec` with `sudo: true` uses the sandbox's own `sudo`. Closing the sandbox deletes it.

Creating a sandbox rejects when Daytona can't create one, or when the `workspace` directory can't be created.

See [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider) for how an isolated sandbox provider syncs the repo.

## `DaytonaOptions`

```ts
// #region imports
import type { DaytonaCreateOptions } from "@ai-hero/sandcastle/sandboxes/daytona";
// #endregion
interface DaytonaOptions {
  readonly apiKey?: string;
  readonly apiUrl?: string;
  readonly target?: string;
  readonly create?: DaytonaCreateOptions;
  readonly env?: Record<string, string>;
  readonly maxOutputTailChars?: number;
}
// #region checked against the source
import type { DaytonaOptions as Source } from "@ai-hero/sandcastle/sandboxes/daytona";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<DaytonaOptions, Source>;
// #endregion
```

The options of [`daytona()`](#daytona). Every field is optional.

| Option               | Default                                                                     | What it does                                                                                                                                                                                   |
| -------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`             | the [`DAYTONA_API_KEY`](./environment-variables.md#daytona-api-key) env var | The Daytona API key. An empty string counts as unset.                                                                                                                                          |
| `apiUrl`             | the [`DAYTONA_API_URL`](./environment-variables.md#daytona-api-url) env var | The Daytona API URL. An empty string counts as unset.                                                                                                                                          |
| `target`             | the [`DAYTONA_TARGET`](./environment-variables.md#daytona-target) env var   | The Daytona target to create sandboxes in. An empty string counts as unset.                                                                                                                    |
| `create`             | none                                                                        | A [`DaytonaCreateOptions`](#daytonacreateoptions): the Daytona SDK's `create()` params, from an image or from a snapshot.                                                                      |
| `env`                | none                                                                        | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). |
| `maxOutputTailChars` | `65536`                                                                     | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.              |

See [Sandbox provider](./pieces-of-a-run.md#sandbox-provider) for what a sandbox provider is.

## `DaytonaCreateOptions`

```ts
// #region imports
import type {
  CreateSandboxFromImageParams,
  CreateSandboxFromSnapshotParams,
} from "@daytona/sdk";
// #endregion
type DaytonaCreateOptions =
  | Omit<CreateSandboxFromImageParams, "envVars">
  | Omit<CreateSandboxFromSnapshotParams, "envVars">;
// #region checked against the source
import type { DaytonaCreateOptions as Source } from "@ai-hero/sandcastle/sandboxes/daytona";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<DaytonaCreateOptions, Source>;
// #endregion
```

The params of the installed `@daytona/sdk`'s `create()`, for a sandbox from an image or from a snapshot, which the `create` option of [`DaytonaOptions`](#daytonaoptions) passes through. It leaves out `envVars`, because the `env` option sets the sandbox's env. [`daytona()`](#daytona) throws when `create` sets `envVars` anyway, and names the option to use. See [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env) for where the sandbox's env comes from.
