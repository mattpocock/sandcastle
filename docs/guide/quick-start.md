# Quick start

By the end of this page, an [agent](./why-sandcastle.md#the-agent) has run in a [sandbox](./why-sandcastle.md#the-sandbox) on your machine and committed to your repo. You install Sandcastle, scaffold its files with `sandcastle init`, then run the TypeScript file init writes.

## What you need

- A git repo to run the agent in.
- [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/).
- [Claude Code](https://claude.com/product/claude-code) installed on your machine.
- A login for Claude Code: a Claude subscription or an Anthropic API key.
- Your OS's [native sandbox](./kinds-of-sandbox.md#native-sandbox-provider):
  - On Linux, and on Windows inside WSL2: [Bubblewrap](https://github.com/containers/bubblewrap). Install it with `sudo apt install bubblewrap`, or your distro's equivalent.
  - On macOS 14 or later: Seatbelt. It ships with macOS.
  - On Windows outside WSL2: [Docker Desktop](https://www.docker.com/) or [Podman](https://podman.io/) instead.

## 1. Install Sandcastle

```bash
npm install --save-dev @ai-hero/sandcastle
```

## 2. Run init

Run init from the root of your repo:

```bash
npx @ai-hero/sandcastle init
```

Init asks five questions. Pick these answers:

1. **Select an agent**: Claude Code. This picks the [agent provider](./pieces-of-a-run.md#agent-provider).
2. **Select a sandbox provider**: the first choice, marked "(recommended)". It is Bubblewrap on Linux and WSL2, and Seatbelt on macOS. On Windows outside WSL2, pick Docker. This picks the [sandbox provider](./pieces-of-a-run.md#sandbox-provider).
3. **Select an issue tracker**: GitHub Issues. The [issue tracker](./loops-tasks-and-timeouts.md#issue-tracker) is where the agent finds its tasks.
4. **Select a template**: `blank`. An [init template](./loops-tasks-and-timeouts.md#init-templates) scaffolds a prompt and a main file for one workflow.
5. **Create a "Sandcastle" GitHub label?**: No.

Other answers add or change questions. [`sandcastle init`](./cli.md#sandcastle-init) lists each one, with the flag that answers it.

When init warns about your machine, run the command the warning names.

Init then writes the [config directory](./pieces-of-a-run.md#config-directory):

```text
.sandcastle/
├── main.mts        # The main file: the TypeScript that starts the run
├── prompt.md       # The prompt: what the agent works on
├── .env.example    # The env vars the agent and issue tracker need
└── .gitignore      # Ignores .env, logs/ and worktrees/
```

Init names the main file `main.ts` instead when your `package.json` has `"type": "module"`.

## 3. Add the agent's login

Copy the env example:

```bash
cp .sandcastle/.env.example .sandcastle/.env
```

Fill in `CLAUDE_CODE_OAUTH_TOKEN` in `.sandcastle/.env`. Run `claude setup-token` on your machine to get one. To use an Anthropic API key instead, uncomment `ANTHROPIC_API_KEY` and fill it in.

The sandbox hides the logins stored on your machine, so the agent [logs in only through these env vars](./pieces-of-a-run.md#agent-logins-and-env). Leave `GH_TOKEN` empty, because the blank template doesn't use GitHub.

## 4. Write the prompt

Open `.sandcastle/prompt.md`, the [prompt](./pieces-of-a-run.md#prompt). Under `# Task`, write a small change for the agent to make and commit:

```markdown
# Task

Add a CONTRIBUTING.md that explains how to run this project's tests. Commit it.
```

## 5. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

Sandcastle starts the sandbox and runs Claude Code inside it. Your terminal shows a `tail -f` command. Run it in a second terminal to follow the [run log](./run-logs.md#run-log), the agent's replies and tool calls as they happen.

## 6. See the agent's commits

```bash
git log --oneline -5
```

The agent's commit is on your current branch. The [branch strategy](./where-commits-land.md#branch-strategy) decides where commits land.

## The main file

Init writes this main file for Claude Code and Bubblewrap. On macOS, it imports Seatbelt instead:

```ts
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";

// Blank template: customize this to build your own orchestration.
// Run this with: npx tsx .sandcastle/main.mts
// Or add to package.json scripts: "sandcastle": "npx tsx .sandcastle/main.mts"

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```

[The pieces of a run](./pieces-of-a-run.md) explains each part of a run.
