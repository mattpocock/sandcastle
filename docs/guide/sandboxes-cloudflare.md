# `@ai-hero/sandcastle/sandboxes/cloudflare`

The Cloudflare Sandboxes sandbox provider and its options. [Sandbox provider](./pieces-of-a-run.md#sandbox-provider) explains what a sandbox provider is.

## `cloudflare()`

```ts
// #region imports
import type { IsolatedSandboxProvider } from "@ai-hero/sandcastle";
import type { CloudflareOptions } from "@ai-hero/sandcastle/sandboxes/cloudflare";
// #endregion
declare function cloudflare(
  options?: CloudflareOptions,
): IsolatedSandboxProvider;
// #region checked against the source
import type { cloudflare as source } from "@ai-hero/sandcastle/sandboxes/cloudflare";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof cloudflare, typeof source>;
// #endregion
```

Returns an isolated sandbox provider that runs the agent in a [Cloudflare Sandbox](https://developers.cloudflare.com/sandbox/), a Container on Cloudflare's network. Pass it as the `sandbox` option of [`run()`](./run.md). It needs no SDK. It talks over HTTP to the Sandcastle bridge, a Worker you deploy to your Cloudflare account, as [Run Sandcastle on Cloudflare Sandboxes](./guide-cloudflare.md) shows.

- `options`: a [`CloudflareOptions`](#cloudflareoptions).

Each sandbox is a new Container, with the id `sandcastle-<uuid>`, and the repo lands in `/home/agent/workspace`. Commands run as the `agent` user. An `exec` with `sudo: true` runs as root. A command keeps running when its connection drops, and the `exec` reconnects and streams its output from where it stopped. `copyIn` sends a file over 100 MB, a Worker request's limit, in 64 MiB parts.

Closing the sandbox destroys it. A failed setup destroys it too, and so does an interrupted run. While a command runs, the bridge keeps the sandbox awake. A host process that dies without destroying its sandbox leaves its command running until the command ends. The sandbox then stops once `inactivityTimeoutMs` passes with no command and no request.

[Containment](./kinds-of-sandbox.md#containment) explains what a sandbox in the cloud protects against.

Creating a sandbox rejects:

- when there is no bridge URL or token;
- when the bridge rejects the token, or can't start the Container;
- when the bridge speaks another protocol than this Sandcastle version, so the bridge needs redeploying;
- when `/home/agent/workspace` can't be created.

An `exec` rejects when the command ends without an exit code, such as when the Container stops under it.

## `CloudflareOptions`

```ts
interface CloudflareOptions {
  readonly url?: string;
  readonly token?: string;
  readonly instance?:
    | "lite"
    | "basic"
    | "standard-1"
    | "standard-2"
    | "standard-3"
    | "standard-4";
  readonly inactivityTimeoutMs?: number;
  readonly env?: Record<string, string>;
  readonly maxOutputTailChars?: number;
}
// #region checked against the source
import type { CloudflareOptions as Source } from "@ai-hero/sandcastle/sandboxes/cloudflare";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<CloudflareOptions, Source>;
// #endregion
```

The options of [`cloudflare()`](#cloudflare). Every field is optional.

| Option                | Default                                                                                       | What it does                                                                                                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`                 | the [`CLOUDFLARE_SANDBOX_URL`](./environment-variables.md#cloudflare-sandbox-url) env var     | The bridge Worker's URL.                                                                                                                                                                       |
| `token`               | the [`CLOUDFLARE_SANDBOX_TOKEN`](./environment-variables.md#cloudflare-sandbox-token) env var | The bridge's bearer token: the `SANDCASTLE_BRIDGE_TOKEN` secret it was deployed with.                                                                                                          |
| `instance`            | `"standard-1"`                                                                                | The Container's [instance type](https://developers.cloudflare.com/containers/platform-details/limits/), which sets its vCPUs, memory and disk.                                                 |
| `inactivityTimeoutMs` | `600000`, 10 minutes                                                                          | How long the sandbox lives with no command running and no request before Cloudflare stops it, in milliseconds. At most 6 hours.                                                                |
| `env`                 | none                                                                                          | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). |
| `maxOutputTailChars`  | `65536`                                                                                       | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.              |

See [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider) for how an isolated sandbox provider syncs the repo.
