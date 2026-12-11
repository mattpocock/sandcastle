# Run Sandcastle with Docker

By the end of this page, your agent runs in a Docker container, started by [`docker()`](./sandboxes-docker.md#docker), and its commits are in your repo.

## What it assumes

- [Sandbox provider](./pieces-of-a-run.md#sandbox-provider): what `sandbox` in a run is.
- [Bind-mount sandbox provider](./kinds-of-sandbox.md#bind-mount-sandbox-provider): how the container reaches your repo.
- [Image](./kinds-of-sandbox.md#image) and [build-image](./kinds-of-sandbox.md#build-image-and-remove-image): what the container starts from, and how it gets rebuilt.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how the agent's login reaches the container.

## 1. Install Docker

Install [Docker Desktop](https://docs.docker.com/desktop/) on macOS or Windows, or [Docker Engine](https://docs.docker.com/engine/install/) on Linux. Start it.

Sandcastle runs the Docker CLI as your user. Check that it works without `sudo`:

```bash
docker info
```

## 2. Install Sandcastle

```bash
npm install --save-dev @ai-hero/sandcastle
```

## 3. Run init with Docker

Run init from the root of your repo, with the `blank` template:

```bash
npx @ai-hero/sandcastle init --sandbox docker --template blank
```

Init writes [`.sandcastle/Dockerfile`](./config-directory.md#sandcastledockerfile), and a main file that passes [`docker()`](./sandboxes-docker.md#docker) as `sandbox`. When init offers to build the image, say yes. [`sandcastle init`](./cli.md#sandcastle-init) lists its other questions, and the flag that answers each one.

## 4. Add the agent's login

Copy [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample), then fill in the agent's login:

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

[Environment variables](./environment-variables.md) says where to get each value.

## 5. Add your project's tools to the image

The [image](./kinds-of-sandbox.md#image) holds every tool the agent can run. Add yours to the `apt-get install` line in `.sandcastle/Dockerfile`, such as `python3`:

```dockerfile
RUN apt-get update && apt-get install -y \
  git \
  curl \
  jq \
  python3 \
  && rm -rf /var/lib/apt/lists/*
```

Then rebuild the image:

```bash
npx sandcastle docker build-image
```

## 6. Set the options you need

Pass options to [`docker()`](./sandboxes-docker.md#docker) in the main file. [`DockerOptions`](./sandboxes-docker.md#dockeroptions) lists each one with its default. This example sets three kinds:

- `cpus`, `memory` and `pidsLimit` cap what the agent can use, so a runaway process can't take over your machine.
- `mounts` gives the agent a host file or directory it needs, such as an `.npmrc`.
- `network` attaches the container to a Docker network, such as the one your Compose database runs on.

```typescript
// #region imports
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const sandbox = docker({
  cpus: 2,
  memory: "4g",
  pidsLimit: 512,
  mounts: [
    {
      hostPath: "~/.npmrc",
      sandboxPath: "/home/agent/.npmrc",
      readonly: true,
    },
  ],
  network: "my-app_default",
});
```

Leave out `mounts` when you have no `~/.npmrc`, because [`docker()`](./sandboxes-docker.md#docker) throws on a missing `hostPath`. Leave out `network` when that network doesn't exist.

An image built on another machine gives its `agent` user that machine's UID and GID. Set `containerUid` and `containerGid` to match them.

## 7. Write the prompt

Open [`.sandcastle/prompt.md`](./config-directory.md#sandcastlepromptmd). Under `# Task`, write a small change for the agent to make and commit.

## 8. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

Init names the main file [`main.ts`](./config-directory.md#sandcastlemaints) when your `package.json` has `"type": "module"`.

Sandcastle starts a container from the image you built, and runs the agent in it. [`docker()`](./sandboxes-docker.md#docker) says when the container is removed.

The agent's commit is on your current branch, where the [branch strategy](./where-commits-land.md#branch-strategy) puts it:

```bash
git log --oneline -5
```

## The complete main file

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: docker({
    cpus: 2,
    memory: "4g",
    pidsLimit: 512,
    mounts: [
      {
        hostPath: "~/.npmrc",
        sandboxPath: "/home/agent/.npmrc",
        readonly: true,
      },
    ],
    network: "my-app_default",
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent with Docker:

- [Claude Code](./guide-claude-code-docker.md)
- [Codex](./guide-codex-docker.md)
- [GitHub Copilot CLI](./guide-copilot-docker.md)
- [Cursor](./guide-cursor-docker.md)
- [OpenCode](./guide-opencode-docker.md)
- [Pi](./guide-pi-docker.md)
- [Mistral Vibe](./guide-vibe-docker.md)
