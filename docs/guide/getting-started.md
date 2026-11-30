# Getting started

New to Sandcastle? [Why Sandcastle](./why-sandcastle.md) explains the problem it solves.

## Prerequisites

- [Git](https://git-scm.com/)
- A sandbox provider: the function, such as `bwrap()` or `docker()`, that creates the sandbox and runs the agent in it. You pass it to `run()` as the `sandbox` option. Built-in options:
  - **Native sandboxes (recommended for local development)**: no image to build and no daemon to run. The agent uses the tools already installed on your [host](./why-sandcastle.md#the-host).
    - `bwrap()` on Linux, and on Windows inside WSL2: needs [Bubblewrap](https://github.com/containers/bubblewrap) (`sudo apt install bubblewrap`, or your distro's equivalent)
    - `seatbelt()` on macOS 14 or later: nothing to install
  - [Docker Desktop](https://www.docker.com/) or [Podman](https://podman.io/): image-based, with a VM boundary on macOS and Windows
  - [Vercel](https://vercel.com/): cloud-based Firecracker microVMs via `@vercel/sandbox`
  - Or [create your own](./sandbox-providers.md#custom-sandbox-providers) using `createBindMountSandboxProvider` or `createIsolatedSandboxProvider`

## Quick start

1. Install the package:

```bash
npm install --save-dev @ai-hero/sandcastle
```

2. Run `npx @ai-hero/sandcastle init`. Init is the one-time setup command: it scaffolds a `.sandcastle` directory with all the files needed, lists your OS's native sandbox first, marked "(recommended)", and checks that it works on your machine.

```bash
npx @ai-hero/sandcastle init
```

3. Copy `.sandcastle/.env.example` to `.sandcastle/.env`, then fill in your default values for `CLAUDE_CODE_OAUTH_TOKEN` (run `claude setup-token` on your host to get one). To use an Anthropic API key instead, uncomment and fill in `ANTHROPIC_API_KEY`. A native sandbox hides your host's stored logins from the agent, so the agent logs in only through these env vars.

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

4. Run the `.sandcastle/main.mts` file with `npx tsx` (init names it `main.ts` instead when your `package.json` has `"type": "module"`)

```bash
npx tsx .sandcastle/main.mts
```

```typescript
// 4. Run the agent via the JS API
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: bwrap(), // seatbelt() on macOS, or docker(), podman(), vercel(), or your own provider
  promptFile: ".sandcastle/prompt.md",
});
```
