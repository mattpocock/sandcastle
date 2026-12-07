# `@ai-hero/sandcastle/sandboxes/vercel`

The Vercel sandbox provider and its options. [Sandbox provider](./pieces-of-a-run.md#sandbox-provider) explains what a sandbox provider is.

## `vercel()`

```ts
// #region imports
import type { IsolatedSandboxProvider } from "@ai-hero/sandcastle";
import type { VercelOptions } from "@ai-hero/sandcastle/sandboxes/vercel";
// #endregion
declare function vercel(options?: VercelOptions): IsolatedSandboxProvider;
// #region checked against the source
import type { vercel as source } from "@ai-hero/sandcastle/sandboxes/vercel";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof vercel, typeof source>;
// #endregion
```

Returns an isolated sandbox provider that runs the agent in a [Vercel Sandbox](https://vercel.com/docs/vercel-sandbox), a Firecracker microVM. Pass it as the `sandbox` option of [`run()`](./run.md). It needs the `@vercel/sandbox` package installed, 2.x to 5.x.

- `options`: a [`VercelOptions`](#verceloptions).

Each sandbox is a new Vercel sandbox, and the repo lands in `/vercel/sandbox/workspace`. An `exec` with `sudo: true` uses the sandbox's own `sudo`. Closing the sandbox stops it. A failed setup stops it too.

Creating a sandbox rejects:

- when a token is set but the team id or project id is missing;
- when Vercel can't create the sandbox, or `/vercel/sandbox/workspace` can't be created.

[Containment](./kinds-of-sandbox.md#containment) explains what a microVM protects against.

## `VercelOptions`

```ts
// #region imports
import type { VercelCreateOptions } from "@ai-hero/sandcastle/sandboxes/vercel";
// #endregion
type VercelOptions = VercelCreateOptions & {
  readonly token?: string;
  readonly teamId?: string;
  readonly projectId?: string;
  readonly env?: Record<string, string>;
  readonly maxOutputTailChars?: number;
};
// #region checked against the source
import type { VercelOptions as Source } from "@ai-hero/sandcastle/sandboxes/vercel";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<VercelOptions, Source>;
// #endregion
```

The options of [`vercel()`](#vercel): every param of [`VercelCreateOptions`](#vercelcreateoptions), plus the five below. Every field is optional.

| Option               | Default                                                                                              | What it does                                                                                                                                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token`              | the [`VERCEL_TOKEN`](./environment-variables.md#vercel-token) env var                                | The Vercel access token. A token needs a team id and a project id too. With no token at all, the SDK's OIDC auth reads [`VERCEL_OIDC_TOKEN`](./environment-variables.md#vercel-oidc-token).    |
| `teamId`             | the [`VERCEL_TEAM_ID`](./environment-variables.md#vercel-team-id) env var, when a token is set       | The Vercel team the sandboxes belong to.                                                                                                                                                       |
| `projectId`          | the [`VERCEL_PROJECT_ID`](./environment-variables.md#vercel-project-id) env var, when a token is set | The Vercel project the sandboxes belong to.                                                                                                                                                    |
| `env`                | none                                                                                                 | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). |
| `maxOutputTailChars` | `65536`                                                                                              | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.              |

`vercel()` throws when it gets `template` or `timeoutMs`, two options it took before it passed the SDK's params through, and names the param to use instead: `image` (`runtime` on `@vercel/sandbox` 4.x and earlier) and `timeout`.

## `VercelCreateOptions`

```ts
// #region imports
import type { Sandbox } from "@vercel/sandbox";
// #endregion
type VercelCreateOptions =
  NonNullable<Parameters<(typeof Sandbox)["create"]>[0]> extends infer Params
    ? Params extends unknown
      ? Omit<Params, "env" | "token" | "teamId" | "projectId">
      : never
    : never;
// #region checked against the source
import type { VercelCreateOptions as Source } from "@ai-hero/sandcastle/sandboxes/vercel";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<VercelCreateOptions, Source>;
// #endregion
```

The `Sandbox.create()` params of the `@vercel/sandbox` version you install, which [`vercel()`](#vercel) passes through as they are, so its options follow that version. It leaves out `env`, which the `env` option of [`VercelOptions`](#verceloptions) sets, and the auth params, which `vercel()` also reads from the environment. Sandcastle supports `@vercel/sandbox` 2.x to 5.x. 4.x and later need Node 22.19 or later.

The params you are most likely to set:

| Param           | Default                                          | What it does                                                                                                                                                                                                                     |
| --------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image`         | `vercel/sandbox/universal`, which ships `claude` | The sandbox image, from the Vercel Container Registry. Other images may ship no agent CLI, so install yours in an `onSandboxReady` hook. On `@vercel/sandbox` 4.x and earlier, `runtime` (such as `"node24"`) picks one instead. |
| `timeout`       | Vercel's default                                 | How long the sandbox lives, in milliseconds.                                                                                                                                                                                     |
| `resources`     | Vercel's default                                 | The vCPUs to allocate. Each vCPU comes with 2048 MB of memory.                                                                                                                                                                   |
| `persistent`    | `false`                                          | Whether Vercel keeps the sandbox's filesystem when it stops. Vercel snapshots a persistent sandbox on each stop, and each snapshot counts against your snapshot storage. Sandcastle sets `false` when you leave it out.          |
| `source`        | an empty sandbox                                 | What the sandbox starts from: a git repo, a tarball or a snapshot.                                                                                                                                                               |
| `ports`         | none                                             | Up to 4 ports to expose from the sandbox.                                                                                                                                                                                        |
| `networkPolicy` | full internet access                             | The sandbox's network policy.                                                                                                                                                                                                    |
| `tags`          | none                                             | Labels for the sandbox. A stopped sandbox stays listed in Vercel, so tag the ones you make to find and delete them later with the SDK's `sandbox.delete()` (5.x).                                                                |

See [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider) for how an isolated sandbox provider syncs the repo.
