# Sandbox providers

This page lists every sandbox provider Sandcastle ships. Each one's Guide covers its setup, and its Reference page lists its options. [Kinds of sandbox](./kinds-of-sandbox.md) teaches what each kind is, and what it lets the agent reach.

| Provider                            | Import path                                | Kind                                                            | Reference                                           |
| ----------------------------------- | ------------------------------------------ | --------------------------------------------------------------- | --------------------------------------------------- |
| [Bubblewrap](./guide-bwrap.md)      | `@ai-hero/sandcastle/sandboxes/bwrap`      | [Native](./kinds-of-sandbox.md#native-sandbox-provider)         | [`sandboxes/bwrap`](./sandboxes-bwrap.md)           |
| [Seatbelt](./guide-seatbelt.md)     | `@ai-hero/sandcastle/sandboxes/seatbelt`   | [Native](./kinds-of-sandbox.md#native-sandbox-provider)         | [`sandboxes/seatbelt`](./sandboxes-seatbelt.md)     |
| [Docker](./guide-docker.md)         | `@ai-hero/sandcastle/sandboxes/docker`     | [Bind-mount](./kinds-of-sandbox.md#bind-mount-sandbox-provider) | [`sandboxes/docker`](./sandboxes-docker.md)         |
| [Podman](./guide-podman.md)         | `@ai-hero/sandcastle/sandboxes/podman`     | [Bind-mount](./kinds-of-sandbox.md#bind-mount-sandbox-provider) | [`sandboxes/podman`](./sandboxes-podman.md)         |
| [E2B](./guide-e2b.md)               | `@ai-hero/sandcastle/sandboxes/e2b`        | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     | [`sandboxes/e2b`](./sandboxes-e2b.md)               |
| [Modal](./guide-modal.md)           | `@ai-hero/sandcastle/sandboxes/modal`      | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     | [`sandboxes/modal`](./sandboxes-modal.md)           |
| [Sprites](./guide-sprites.md)       | `@ai-hero/sandcastle/sandboxes/sprites`    | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     | [`sandboxes/sprites`](./sandboxes-sprites.md)       |
| [Vercel](./guide-vercel.md)         | `@ai-hero/sandcastle/sandboxes/vercel`     | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     | [`sandboxes/vercel`](./sandboxes-vercel.md)         |
| [Daytona](./guide-daytona.md)       | `@ai-hero/sandcastle/sandboxes/daytona`    | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     | [`sandboxes/daytona`](./sandboxes-daytona.md)       |
| [Cloudflare](./guide-cloudflare.md) | `@ai-hero/sandcastle/sandboxes/cloudflare` | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     | [`sandboxes/cloudflare`](./sandboxes-cloudflare.md) |
| [No-sandbox](./guide-no-sandbox.md) | `@ai-hero/sandcastle/sandboxes/no-sandbox` | [No-sandbox](./kinds-of-sandbox.md#no-sandbox-provider)         | [`sandboxes/no-sandbox`](./sandboxes-no-sandbox.md) |

Others publish sandbox providers as their own packages. [Community providers](./community-providers.md) lists them.
