# Run Sandcastle with Podman

By the end of this page, your agent runs in a Podman container, started by [`podman()`](./sandboxes-podman.md#podman), and its commits are in your repo.

## What it assumes

- [Sandbox provider](./pieces-of-a-run.md#sandbox-provider): what `sandbox` in a run is.
- [Bind-mount sandbox provider](./kinds-of-sandbox.md#bind-mount-sandbox-provider): how the container reaches your repo.
- [Image](./kinds-of-sandbox.md#image) and [build-image](./kinds-of-sandbox.md#build-image-and-remove-image): what the container starts from, and how it gets rebuilt.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how the agent's login reaches the container.

## 1. Install Podman

Install [Podman](https://podman.io/docs/installation). On Linux, Podman needs nothing more to start.

On macOS and Windows, Podman runs containers in a Podman Machine. Create one and start it:

```bash
podman machine init
podman machine start
```

## 2. Install Sandcastle

```bash
npm install --save-dev @ai-hero/sandcastle
```

## 3. Run init with Podman

Run init from the root of your repo, with the `blank` template:

```bash
npx @ai-hero/sandcastle init --sandbox podman --template blank
```

Init writes [`.sandcastle/Containerfile`](./config-directory.md#sandcastlecontainerfile), and a main file that passes [`podman()`](./sandboxes-podman.md#podman) as `sandbox`. When init offers to build the image, say yes. [`sandcastle init`](./cli.md#sandcastle-init) lists its other questions, and the flag that answers each one.

## 4. Add the agent's login

Copy [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample), then fill in the agent's login:

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

[Environment variables](./environment-variables.md) says where to get each value.

## 5. Add your project's tools to the image

The [image](./kinds-of-sandbox.md#image) holds every tool the agent can run. Add yours to the `apt-get install` line in `.sandcastle/Containerfile`, such as `python3`:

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
npx sandcastle podman build-image
```

## 6. Set the options you need

Pass options to [`podman()`](./sandboxes-podman.md#podman) in the main file. [`PodmanOptions`](./sandboxes-podman.md#podmanoptions) lists each one with its default. This example sets three kinds:

- `cpus`, `memory` and `pidsLimit` cap what the agent can use, so a runaway process can't take over your machine.
- `mounts` gives the agent a host file or directory it needs, such as an `.npmrc`.
- `network` attaches the container to a Podman network, such as the one your database container runs on.

```typescript
// #region imports
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

const sandbox = podman({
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
  network: "my-app",
});
```

Leave out `mounts` when you have no `~/.npmrc`, because [`podman()`](./sandboxes-podman.md#podman) throws on a missing `hostPath`. Leave out `network` when that network doesn't exist.

On rootful Podman, set `userns: false`.

When you change the `agent` user's UID or GID in the Containerfile, set `containerUid` and `containerGid` to match.

## 7. Write the prompt

Open [`.sandcastle/prompt.md`](./config-directory.md#sandcastlepromptmd). Under `# Task`, write a small change for the agent to make and commit.

## 8. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

Init names the main file [`main.ts`](./config-directory.md#sandcastlemaints) when your `package.json` has `"type": "module"`.

Sandcastle starts a container from the image you built, and runs the agent in it. [`podman()`](./sandboxes-podman.md#podman) says when the container is removed.

The agent's commit is on your current branch, where the [branch strategy](./where-commits-land.md#branch-strategy) puts it:

```bash
git log --oneline -5
```

## The complete main file

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: podman({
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
    network: "my-app",
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent with Podman:

- [Claude Code](./guide-claude-code-podman.md)
- [Codex](./guide-codex-podman.md)
- [GitHub Copilot CLI](./guide-copilot-podman.md)
- [Cursor](./guide-cursor-podman.md)
- [OpenCode](./guide-opencode-podman.md)
- [Pi](./guide-pi-podman.md)
- [Mistral Vibe](./guide-vibe-podman.md)
