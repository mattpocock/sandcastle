# Init

Run init once in a new repo. It asks for each choice, or takes them all as flags:

```bash
npx @ai-hero/sandcastle init

# Or, non-interactively:
npx @ai-hero/sandcastle init --agent claude-code --sandbox docker \
  --issue-tracker github-issues --template simple-loop \
  --create-label true --build-image true
```

## What init does

You choose a sandbox provider during init. Init lists your OS's native sandbox first, preselected and marked "(recommended)": `bwrap` on Linux and WSL2, `seatbelt` on macOS. Docker and Podman follow. On Windows outside WSL2, only Docker and Podman are offered.

- **A native provider** (`bwrap`, `seatbelt`) writes no Dockerfile and skips the build-image step. Init checks your host: it warns, with the exact command to run, when the sandbox tool doesn't work yet (for example `bwrap` isn't installed) or the chosen agent's CLI isn't on your `PATH`, and still writes the files. With Beads, the main file mounts your `.beads/` at its host path and the agent uses your host's `bd`. With GitHub Issues, put a `GH_TOKEN` in `.sandcastle/.env`, because the sandbox hides your host's `gh` login.
- **Docker** writes a `Dockerfile`; **Podman** writes a `Containerfile` and uses `sandcastle podman build-image` for the build step.

Init detects your host package manager (npm, pnpm, yarn, or bun) from a `packageManager` field or lockfile, defaulting to npm. Templates whose `main` file imports a host dependency — the planner templates import [Zod](https://zod.dev) for their `<plan>` output schema — ask you to install it with that package manager when it isn't already in your `package.json`, so the first `npx tsx .sandcastle/main.ts` doesn't fail with `ERR_MODULE_NOT_FOUND`.

Every question has a flag, so init can run in CI or a script: see [`sandcastle init`](./cli.md#sandcastle-init).

Creates the following files:

```
.sandcastle/
├── Dockerfile      # Sandbox environment (Docker only; Containerfile for Podman; none for bwrap/seatbelt)
├── main.mts        # Agent entry point (main.ts in an ESM package)
├── prompt.md       # Agent instructions
├── .env.example    # Token placeholders
└── .gitignore      # Ignores .env, logs/, worktrees/
```

Each file is described in the [config directory](./config-directory.md) reference.

## Templates

`sandcastle init` asks you to choose a sandbox provider (your OS's native sandbox, Docker or Podman), an issue tracker (GitHub Issues, Beads, or Custom), which is where the agent finds its tasks: the pieces of work it picks up, one per iteration, and a template, which scaffolds a ready-to-use prompt and `main.mts` suited to a specific workflow. If your project's `package.json` has `"type": "module"`, the file will be named `main.ts` instead. Choosing **Custom** scaffolds the project in a deliberately broken-until-configured state plus a `.sandcastle/SETUP_ISSUE_TRACKER.md` prompt you feed to your coding agent, which wires up your own tracker by editing the scaffolded files in place. Five templates are available:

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

## Related terms

- [Sandbox providers](./sandbox-providers.md): the providers init offers, and build-image
- [Agent providers](./agent-providers.md): the agents init offers
- [Prompts](./prompts.md): the scaffolded `prompt.md`
- [Iterations](./iterations.md): an iteration works on one task from the issue tracker
- [CLI](./cli.md): every `sandcastle init` flag
- [Config directory](./config-directory.md): every file init writes, and the Dockerfile
