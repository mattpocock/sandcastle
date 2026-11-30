# `@ai-hero/sandcastle/sandboxes/sprites`

The Fly.io Sprites sandbox provider and its options.

## `sprites()`

```ts
// #region imports
import type { IsolatedSandboxProvider } from "@ai-hero/sandcastle";
import type { SpritesOptions } from "@ai-hero/sandcastle/sandboxes/sprites";
// #endregion
declare function sprites(options?: SpritesOptions): IsolatedSandboxProvider;
// #region checked against the source
import type { sprites as source } from "@ai-hero/sandcastle/sandboxes/sprites";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof sprites, typeof source>;
// #endregion
```

Returns an isolated sandbox provider that runs each sandbox in a new [Fly.io Sprite](https://fly.io/sprites). Pass it as the `sandbox` option of [`run()`](./run.md). It needs the `@fly/sprites` package installed.

- `options`: a [`SpritesOptions`](#spritesoptions).

The repo lands in `/home/sprite/workspace`. An `exec` with `sudo: true` uses the Sprite's own passwordless `sudo`. A Sprite runs until it is deleted. Closing the sandbox deletes it, and so does a failed setup. When the process is interrupted (`SIGINT`, `SIGTERM`) or exits without closing the sandbox, a background process deletes the Sprite.

Creating a sandbox rejects:

- when the Sprite can't be created, after deleting any half-made Sprite;
- when there is no token: no `token` option, no [`SPRITES_TOKEN`](./environment-variables.md#sprites-token) and no [`SPRITE_TOKEN`](./environment-variables.md#sprite-token);
- when `/home/sprite/workspace` can't be created.

See [Run Sandcastle on Fly.io Sprites](./guide-sprites.md) for installing the SDK and the Sprite base image. See [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider) for how an isolated sandbox provider syncs the repo.

## `SpritesOptions`

```ts
interface SpritesOptions {
  readonly token?: string;
  readonly env?: Record<string, string>;
  readonly maxOutputTailChars?: number;
}
// #region checked against the source
import type { SpritesOptions as Source } from "@ai-hero/sandcastle/sandboxes/sprites";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<SpritesOptions, Source>;
// #endregion
```

The options of [`sprites()`](#sprites). Every field is optional.

| Option               | Default                                                                                                                                         | What it does                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token`              | the [`SPRITES_TOKEN`](./environment-variables.md#sprites-token) env var, then the [`SPRITE_TOKEN`](./environment-variables.md#sprite-token) one | The Sprites API token.                                                                                                                                                                         |
| `env`                | none                                                                                                                                            | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). |
| `maxOutputTailChars` | `65536`                                                                                                                                         | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.              |

See [Run Sandcastle on Fly.io Sprites](./guide-sprites.md) for where to put the token.
