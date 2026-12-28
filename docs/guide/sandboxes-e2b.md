# `@ai-hero/sandcastle/sandboxes/e2b`

The E2B sandbox provider and its options.

## `e2b()`

```ts
// #region imports
import type { IsolatedSandboxProvider } from "@ai-hero/sandcastle";
import type { E2BOptions } from "@ai-hero/sandcastle/sandboxes/e2b";
// #endregion
declare function e2b(options?: E2BOptions): IsolatedSandboxProvider;
// #region checked against the source
import type { e2b as source } from "@ai-hero/sandcastle/sandboxes/e2b";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof e2b, typeof source>;
// #endregion
```

Returns an [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider) that runs the agent in an [E2B](https://e2b.dev) sandbox. Pass it as the `sandbox` option of [`run()`](./run.md). It needs the `e2b` package installed, and the `e2b` package needs Node 22.19 or later on the host.

- `options`: an [`E2BOptions`](#e2boptions).

Each sandbox is a new E2B sandbox, and the repo lands in `$HOME/workspace`. Closing the sandbox kills it. E2B kills it when `timeoutMs` runs out. An `exec` with `sudo: true` runs as E2B's `root` user. A sandbox is never paused.

Creating a sandbox rejects when E2B can't create one, or when `$HOME/workspace` can't be created. In the second case the sandbox is killed first.

Sandcastle names itself in the `User-Agent` of E2B API requests, as `ai-hero-sandcastle/<version>`. The E2B SDK stores this process-wide, so once a sandbox is created, your own E2B calls in the same process carry it too. A `User-Agent` passed in `headers` replaces it.

[Run Sandcastle on E2B](./guide-e2b.md) walks through installing the SDK and choosing a template.

## `E2BOptions`

```ts
// #region imports
import type { SandboxOpts } from "e2b";
// #endregion
interface E2BOptions extends Omit<SandboxOpts, "envs" | "lifecycle"> {
  readonly env?: Record<string, string>;
  readonly maxOutputTailChars?: number;
}
// #region checked against the source
import type { E2BOptions as Source } from "@ai-hero/sandcastle/sandboxes/e2b";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<E2BOptions, Source>;
// #endregion
```

The options of [`e2b()`](#e2b). Every field is optional. They include every option of the E2B SDK's `Sandbox.create()` (`template`, `apiKey`, `metadata`, `network` and so on) except `envs` and `lifecycle`, which the provider sets. [`e2b()`](#e2b) throws when it gets either anyway, and names the option to use instead.

| Option               | Default                                                             | What it does                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env`                | none                                                                | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). |
| `maxOutputTailChars` | `65536`                                                             | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.              |
| `apiKey`             | the [`E2B_API_KEY`](./environment-variables.md#e2b-api-key) env var | The E2B API key. An empty string counts as unset.                                                                                                                                              |
| `domain`             | the [`E2B_DOMAIN`](./environment-variables.md#e2b-domain) env var   | The E2B API domain, for self-hosted or E2B-compatible endpoints. Leave unset for `e2b.app`.                                                                                                    |
| `timeoutMs`          | 30 minutes                                                          | How long the sandbox lives. E2B kills it when it runs out. E2B's free Hobby plan caps it at an hour.                                                                                           |
| `template`           | E2B's default template                                              | The E2B template to start from. [Run Sandcastle on E2B](./guide-e2b.md#3-pick-a-template-with-your-agents-cli) names the templates that ship an agent CLI.                                     |

[Run Sandcastle on E2B](./guide-e2b.md#2-set-your-api-key) shows where to put the API key.
