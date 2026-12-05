---
"@ai-hero/sandcastle": minor
---

The isolated sandbox providers take the installed SDK's own create options, minus the keys Sandcastle sets itself, so their types follow the SDK version you install.

- **`vercel()`** takes every `Sandbox.create()` param of the installed `@vercel/sandbox` (`image`, `source`, `resources`, `ports`, `timeout`, `networkPolicy`, `region`, `tags`, `mounts`, …) instead of a hand-copied subset. It no longer sends `runtime`, which `@vercel/sandbox` 5.0.0 removed: use `image` (on 4.x and earlier, `runtime` still passes through as the SDK's own param). The `template` and `timeoutMs` aliases are gone: use `image` (or `runtime` before 5.x) and `timeout`. Passing either throws at construction, naming the param to use. `persistent` still defaults to `false`. The peer range is now `>=2.0.0 <6.0.0` (was `>=1.0.0`), so `@vercel/sandbox` 5.x is supported and 1.x is not.
- **`sprites()`** gains `create`, passed to `createSprite()`: `config: { ramMB, cpus, region, storageGB }`, `labels`, `urlSettings`, `waitForCapacity`, `runtime`.
- **`e2b()`**, **`modal()`** and **`daytona()`** throw at construction when a key their types omit is set anyway (from untyped code), naming the option to use: `envs` and `lifecycle` on `e2b()`, `create.env` and `create.timeoutMs` on `modal()`, `create.envVars` on `daytona()`. `modal()` exports `ModalCreateOptions`, `daytona()` `DaytonaCreateOptions`, `sprites()` `SpritesCreateOptions` and `vercel()` `VercelCreateOptions`.

**Behaviour change: env precedence on `modal()` and `daytona()`.** The provider's `env` option is now the only way to set the sandbox's env; the SDK's own env key is no longer accepted. The sandbox env is now exactly the env every provider gets: the keys declared in `.sandcastle/.env`, overridden by the provider's `env`, overridden by the agent provider's `env` (a key in both provider `env`s is an error, as before).

- `modal()`: `create.env` used to be merged last, over all of that, so a key in `create.env` won over the same key in `.sandcastle/.env`, in `modal({ env })` (and the `IS_SANDBOX=1` it defaults), and in the agent provider's `env`. `create.env` is now a type error and throws at construction. Move those variables to `modal({ env })`: there they still win over `.sandcastle/.env` and `IS_SANDBOX`, but no longer over the agent provider's `env`, and a key in both throws.
- `daytona()`: `create.envVars` used to be merged last the same way, and won over `.sandcastle/.env`, `daytona({ env })` and the agent provider's `env`. `create.envVars` is now a type error and throws at construction. Move those variables to `daytona({ env })`, with the same result as for `modal()`.
