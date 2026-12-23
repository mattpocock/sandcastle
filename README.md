<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://res.cloudinary.com/total-typescript/image/upload/v1775033787/readme-sandcastle-ondark_2x.png">
    <source media="(prefers-color-scheme: light)" srcset="https://res.cloudinary.com/total-typescript/image/upload/v1775033787/readme-sandcastle-onlight_2x.png">
    <img alt="Sandcastle" src="https://res.cloudinary.com/total-typescript/image/upload/v1775033787/readme-sandcastle-onlight_2x.png" height="200" style="margin-bottom: 20px;">
  </picture>
</div>

## What is Sandcastle?

A TypeScript library that runs your coding agent in a sandbox, so you can leave it to work. [Why Sandcastle](./docs/guide/why-sandcastle.md) explains the problem it solves.

## Documentation

The docs live in [`docs/guide`](./docs/guide) and are published at [aihero.dev/sandcastle](https://www.aihero.dev/sandcastle).

- [Quick start](./docs/guide/quick-start.md): install Sandcastle, run `sandcastle init`, and run your first agent
- Learn: [Why Sandcastle](./docs/guide/why-sandcastle.md), [The pieces of a run](./docs/guide/pieces-of-a-run.md), [Kinds of sandbox](./docs/guide/kinds-of-sandbox.md), [Where commits land](./docs/guide/where-commits-land.md), [Hooks](./docs/guide/hooks.md), [Prompts](./docs/guide/prompts.md), [Loops, tasks and timeouts](./docs/guide/loops-tasks-and-timeouts.md), [Sessions and structured output](./docs/guide/sessions-and-structured-output.md), [Watching a run](./docs/guide/run-logs.md), [Beyond `run()`](./docs/guide/beyond-run.md)
- Guides: [Sandbox providers](./docs/guide/sandbox-providers.md), [Agent providers](./docs/guide/agent-providers.md), [Community providers](./docs/guide/community-providers.md), [Run Sandcastle with Docker](./docs/guide/guide-docker.md), [Run Sandcastle with Podman](./docs/guide/guide-podman.md), [Run Sandcastle with Bubblewrap on Linux](./docs/guide/guide-bwrap.md), [Run Sandcastle with Seatbelt on macOS](./docs/guide/guide-seatbelt.md), [Run Sandcastle without a sandbox](./docs/guide/guide-no-sandbox.md), [Run Sandcastle on E2B](./docs/guide/guide-e2b.md), [Run Sandcastle on Modal](./docs/guide/guide-modal.md), [Run Sandcastle on Fly.io Sprites](./docs/guide/guide-sprites.md), [Run Sandcastle on Vercel Sandbox](./docs/guide/guide-vercel.md), [Run Sandcastle on Daytona](./docs/guide/guide-daytona.md), [Run Sandcastle on Cloudflare Sandboxes](./docs/guide/guide-cloudflare.md), [Run Sandcastle with Claude Code](./docs/guide/guide-claude-code.md), [Run Sandcastle with Codex](./docs/guide/guide-codex.md), [Run Sandcastle with GitHub Copilot CLI](./docs/guide/guide-copilot.md), [Run Sandcastle with Cursor](./docs/guide/guide-cursor.md), [Run Sandcastle with OpenCode](./docs/guide/guide-opencode.md), [Run Sandcastle with Pi](./docs/guide/guide-pi.md), [Run Sandcastle with Mistral Vibe](./docs/guide/guide-vibe.md), [Use Claude through Bedrock or Vertex](./docs/guide/bedrock-and-vertex.md), [Keep agent secrets in a password manager](./docs/guide/password-manager-secrets.md)
- Reference: [`run()`](./docs/guide/run.md), [`createSandbox()`](./docs/guide/create-sandbox.md), [`createWorktree()`](./docs/guide/create-worktree.md), [CLI](./docs/guide/cli.md), [Config directory](./docs/guide/config-directory.md), [Environment variables](./docs/guide/environment-variables.md), [Agent provider API](./docs/guide/agent-provider-api.md), [Sandbox provider API](./docs/guide/sandbox-provider-api.md), [Branch strategy types](./docs/guide/branch-strategy-types.md), [Structured output API](./docs/guide/structured-output-api.md), [Session API](./docs/guide/session-api.md), [Option types](./docs/guide/option-types.md), [Errors](./docs/guide/errors.md)
- Sandbox reference: [`sandboxes/bwrap`](./docs/guide/sandboxes-bwrap.md), [`sandboxes/seatbelt`](./docs/guide/sandboxes-seatbelt.md), [`sandboxes/docker`](./docs/guide/sandboxes-docker.md), [`sandboxes/podman`](./docs/guide/sandboxes-podman.md), [`sandboxes/e2b`](./docs/guide/sandboxes-e2b.md), [`sandboxes/modal`](./docs/guide/sandboxes-modal.md), [`sandboxes/sprites`](./docs/guide/sandboxes-sprites.md), [`sandboxes/vercel`](./docs/guide/sandboxes-vercel.md), [`sandboxes/daytona`](./docs/guide/sandboxes-daytona.md), [`sandboxes/cloudflare`](./docs/guide/sandboxes-cloudflare.md), [`sandboxes/no-sandbox`](./docs/guide/sandboxes-no-sandbox.md)

## Development

```bash
npm install
npm run build    # Bundle with tsup
npm test         # Run tests with vitest
npm run typecheck # Type-check
```

## License

MIT
