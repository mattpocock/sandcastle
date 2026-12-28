<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://res.cloudinary.com/total-typescript/image/upload/v1775033787/readme-sandcastle-ondark_2x.png">
    <source media="(prefers-color-scheme: light)" srcset="https://res.cloudinary.com/total-typescript/image/upload/v1775033787/readme-sandcastle-onlight_2x.png">
    <img alt="Sandcastle" src="https://res.cloudinary.com/total-typescript/image/upload/v1775033787/readme-sandcastle-onlight_2x.png" height="200" style="margin-bottom: 20px;">
  </picture>
</div>

## What is Sandcastle?

A TypeScript library for running AI coding agents in sandboxes:

1. You create a sandbox with `createSandbox()`, from any provider. It starts empty, with only the env you give it.
2. You set it up with `sandbox.exec()`: clone your repo, install its dependencies.
3. You run an agent in it with `sandbox.session()`, and get its final message, or typed output, back. A session can also detach, carry on after your process exits, and report back when it's done.

Sandcastle is provider-agnostic. It ships with native sandboxes that use your OS's own process sandbox (Bubblewrap on Linux and WSL2, Seatbelt on macOS), image-based providers for Docker and Podman, cloud providers for Daytona, E2B, Fly.io Sprites, Modal and Vercel, and `host()` for a throwaway CI runner, and you can create your own. Agents: Claude Code, Codex, Cursor, OpenCode, Copilot and Pi.

> Pre-release: the API may still change.

## Quick start

```bash
npm install @ai-hero/sandcastle
npx sandcastle init
```

`sandcastle init` asks for an agent and a sandbox provider, and scaffolds `.sandcastle/` with a main file that creates one sandbox and runs one session:

```ts
import { claudeCode, createSandbox } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";

await using sandbox = await createSandbox({
  provider: bwrap(),
  env: { GH_TOKEN: token, CLAUDE_CODE_OAUTH_TOKEN: claudeToken },
  timeLimitMinutes: 60,
});
await sandbox.exec(
  'git clone "https://x-access-token:$GH_TOKEN@github.com/you/repo.git" .',
);

const result = await sandbox.session({
  agent: claudeCode("opus"),
  prompt: "Fix the failing test, then commit.",
});
console.log(result.finalMessage);
```

## Documentation

The docs live in [`docs/reference`](./docs/reference):

- Sandbox providers: [Bubblewrap](./docs/reference/bwrap.md), [Seatbelt](./docs/reference/seatbelt.md), [Docker](./docs/reference/docker.md), [Podman](./docs/reference/podman.md), [E2B](./docs/reference/e2b.md), [Fly.io Sprites](./docs/reference/sprites.md), [Modal](./docs/reference/modal.md), [Vercel](./docs/reference/vercel.md), [Host](./docs/reference/host.md)
- Agents: [Typed agent configuration](./docs/reference/agent-config.md)
- Tasks: [Bundled tasks](./docs/reference/bundled-tasks.md) (`@ai-hero/sandcastle/tasks`)
- Testing: `fakeSandbox()` and `fakeAgent()` from `@ai-hero/sandcastle/testing`

## Development

```bash
npm install
npm run build    # Bundle with tsup
npm test         # Run tests with vitest
npm run typecheck # Type-check
```

## License

MIT
