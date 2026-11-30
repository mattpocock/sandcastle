# Init

Init is the one-time setup command, `sandcastle init`. The [Quick start](./quick-start.md#2-run-init) walks through what it asks, checks and writes.

## Config directory (`.sandcastle/`)

All per-repo sandbox configuration lives in `.sandcastle/`. Run `sandcastle init` to create it.

## Templates

`sandcastle init` asks you to choose an issue tracker: GitHub Issues, Beads or Custom. The issue tracker is where the agent finds its tasks, the pieces of work it picks up, one per iteration. Init also asks for a template. A template scaffolds a prompt and a main file for one workflow. Choosing **Custom** scaffolds the project in a deliberately broken-until-configured state plus a `.sandcastle/SETUP_ISSUE_TRACKER.md` prompt you feed to your coding agent, which wires up your own tracker by editing the scaffolded files in place. Five templates are available:

| Template                       | Description                                                               |
| ------------------------------ | ------------------------------------------------------------------------- |
| `blank`                        | Bare scaffold — write your own prompt and orchestration                   |
| `simple-loop`                  | Picks issues one by one and closes them                                   |
| `sequential-reviewer`          | Implements issues one by one, with a code review step after each          |
| `parallel-planner`             | Plans parallelizable issues, executes on separate branches, then merges   |
| `parallel-planner-with-review` | Plans parallelizable issues, executes with per-branch review, then merges |

Select a template during `sandcastle init` when prompted, or re-run init in a fresh repo to try a different one.

## Template arguments

The scaffold templates contain template arguments, `{{KEY}}` placeholders that init replaces with your choices as it writes the files: for example, `{{ISSUE_TRACKER_TOOLS}}` in the Dockerfile becomes the setup for the issue tracker you chose. They use the same `{{KEY}}` syntax as [prompt arguments](./prompts.md#prompt-arguments-with-key), but init fills them in once, when it writes the file.

## Custom Dockerfile

The `.sandcastle/Dockerfile` controls the sandbox environment. The default template installs:

- **Node.js 22** (base image)
- **git**, **curl**, **jq** (system dependencies)
- **GitHub CLI** (`gh`)
- **Claude Code CLI**
- A non-root `agent` user (required — Claude runs as this user)

When customizing the Dockerfile, ensure you keep:

- A non-root user (the default `agent` user) for Claude to run as
- `git` (required for commits and branch operations)
- `gh` (required for issue fetching)
- Claude Code CLI installed and on PATH

Add your project-specific dependencies (e.g., language runtimes, build tools) to the Dockerfile as needed.

## Related terms

- [Sandbox providers](./sandbox-providers.md): the providers init offers, and build-image
- [Agent providers](./agent-providers.md): the agents init offers
- [Prompts](./prompts.md): the scaffolded `prompt.md`
- [Iterations](./iterations.md): an iteration works on one task from the issue tracker
- [CLI commands](./cli.md): every `sandcastle init` flag
