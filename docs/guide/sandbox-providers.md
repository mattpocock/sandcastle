# Sandbox providers

This page lists every sandbox provider Sandcastle ships. Some need setup beyond their kind, and their sections below cover it. [Kinds of sandbox](./kinds-of-sandbox.md) teaches what each kind is, and what it lets the agent reach.

| Provider   | Import path                                | Kind                                                            |
| ---------- | ------------------------------------------ | --------------------------------------------------------------- |
| Bubblewrap | `@ai-hero/sandcastle/sandboxes/bwrap`      | [Native](./kinds-of-sandbox.md#native-sandbox-provider)         |
| Seatbelt   | `@ai-hero/sandcastle/sandboxes/seatbelt`   | [Native](./kinds-of-sandbox.md#native-sandbox-provider)         |
| Docker     | `@ai-hero/sandcastle/sandboxes/docker`     | [Bind-mount](./kinds-of-sandbox.md#bind-mount-sandbox-provider) |
| Podman     | `@ai-hero/sandcastle/sandboxes/podman`     | [Bind-mount](./kinds-of-sandbox.md#bind-mount-sandbox-provider) |
| E2B        | `@ai-hero/sandcastle/sandboxes/e2b`        | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     |
| Modal      | `@ai-hero/sandcastle/sandboxes/modal`      | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     |
| Sprites    | `@ai-hero/sandcastle/sandboxes/sprites`    | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     |
| Vercel     | `@ai-hero/sandcastle/sandboxes/vercel`     | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     |
| Daytona    | `@ai-hero/sandcastle/sandboxes/daytona`    | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     |
| No-sandbox | `@ai-hero/sandcastle/sandboxes/no-sandbox` | [No-sandbox](./kinds-of-sandbox.md#no-sandbox-provider)         |

[Run Sandcastle with Bubblewrap on Linux](./guide-bwrap.md), [Run Sandcastle with Seatbelt on macOS](./guide-seatbelt.md) and [Run Sandcastle without a sandbox](./guide-no-sandbox.md) set up the native and no-sandbox providers.

## Fly.io Sprites: `sprites()`

[`sprites()`](./sandboxes-sprites.md#sprites) runs each sandbox in a new [Fly.io Sprite](https://fly.io/sprites), a Linux microVM. Install the SDK alongside Sandcastle:

```bash
npm install @fly/sprites
```

- **Auth.** Set a Sprites token in [`SPRITES_TOKEN`](./environment-variables.md#sprites-token) in your shell. [`SpritesOptions`](./sandboxes-sprites.md#spritesoptions) lists the other ways to pass it.
- **Node 24.** `@fly/sprites` asks for Node 24 or later on the host.
- **Image.** Sprites have one base image, with `git`, Node and the `claude` CLI already installed. Install any other agent's CLI in an `onSandboxReady` hook.
- **Teardown.** A Sprite keeps running until it's deleted. [`sprites()`](./sandboxes-sprites.md#sprites) lists when Sandcastle deletes it.
- **`sandboxId`** is the Sprite's name, which the Sprites CLI and API take.

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: sprites({
    env: { MY_VAR: "value" }, // merged at launch, like docker()'s env
  }),
  prompt: "...",
});
```
