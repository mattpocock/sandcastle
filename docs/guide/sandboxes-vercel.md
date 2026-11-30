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

Returns an isolated sandbox provider that runs the agent in a [Vercel Sandbox](https://vercel.com/docs/vercel-sandbox), a Firecracker microVM. Pass it as the `sandbox` option of [`run()`](./run.md). It needs the `@vercel/sandbox` package installed.

- `options`: a [`VercelOptions`](#verceloptions).

Each sandbox is a new Vercel sandbox, and the repo lands in `/vercel/sandbox/workspace`. An `exec` with `sudo: true` uses the sandbox's own `sudo`. Closing the sandbox stops it. A failed setup stops it too.

Creating a sandbox rejects:

- when a token is set but the team id or project id is missing;
- when Vercel can't create the sandbox, or `/vercel/sandbox/workspace` can't be created.

[Containment](./kinds-of-sandbox.md#containment) explains what a microVM protects against.

## `VercelOptions`

```ts
interface VercelOptions {
  readonly token?: string;
  readonly source?:
    | {
        type: "git";
        url: string;
        depth?: number;
        revision?: string;
        username?: string;
        password?: string;
      }
    | { type: "tarball"; url: string }
    | { type: "snapshot"; snapshotId: string };
  readonly ports?: number[];
  readonly timeout?: number;
  readonly resources?: { vcpus: number };
  readonly runtime?: string;
  readonly networkPolicy?: Record<string, unknown>;
  readonly projectId?: string;
  readonly teamId?: string;
  readonly timeoutMs?: number;
  readonly template?: string;
  readonly persistent?: boolean;
  readonly env?: Record<string, string>;
  readonly maxOutputTailChars?: number;
}
// #region checked against the source
import type { VercelOptions as Source } from "@ai-hero/sandcastle/sandboxes/vercel";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<VercelOptions, Source>;
// #endregion
```

The options of [`vercel()`](#vercel). Every field is optional.

| Option               | Default                                                                                              | What it does                                                                                                                                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token`              | the [`VERCEL_TOKEN`](./environment-variables.md#vercel-token) env var                                | The Vercel access token. A token needs a team id and a project id too. With no token at all, the SDK's OIDC auth reads [`VERCEL_OIDC_TOKEN`](./environment-variables.md#vercel-oidc-token).    |
| `teamId`             | the [`VERCEL_TEAM_ID`](./environment-variables.md#vercel-team-id) env var, when a token is set       | The Vercel team the sandboxes belong to.                                                                                                                                                       |
| `projectId`          | the [`VERCEL_PROJECT_ID`](./environment-variables.md#vercel-project-id) env var, when a token is set | The Vercel project the sandboxes belong to.                                                                                                                                                    |
| `runtime`            | Vercel's default image, which ships agent CLIs                                                       | The sandbox image, such as `"node24"` or `"python3.13"`. The named runtimes ship no agent CLI, so install yours in an `onSandboxReady` hook.                                                   |
| `template`           | none                                                                                                 | Another name for `runtime`. `runtime` wins when both are set.                                                                                                                                  |
| `timeout`            | Vercel's default                                                                                     | How long the sandbox lives, in milliseconds.                                                                                                                                                   |
| `timeoutMs`          | none                                                                                                 | Another name for `timeout`. `timeout` wins when both are set.                                                                                                                                  |
| `resources`          | Vercel's default                                                                                     | The vCPUs to allocate. Each vCPU comes with 2048 MB of memory.                                                                                                                                 |
| `persistent`         | `false`                                                                                              | Whether Vercel keeps the sandbox's filesystem when it stops. Vercel snapshots a persistent sandbox on each stop. Each snapshot counts against your snapshot storage.                           |
| `source`             | an empty sandbox                                                                                     | What the sandbox starts from: a git repo, a tarball or a snapshot.                                                                                                                             |
| `ports`              | none                                                                                                 | Up to 4 ports to expose from the sandbox.                                                                                                                                                      |
| `networkPolicy`      | full internet access                                                                                 | The sandbox's network policy, passed to Vercel.                                                                                                                                                |
| `env`                | none                                                                                                 | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). |
| `maxOutputTailChars` | `65536`                                                                                              | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.              |

See [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider) for how an isolated sandbox provider syncs the repo.
