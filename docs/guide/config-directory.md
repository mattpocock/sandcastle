# Config directory

The [config directory](./pieces-of-a-run.md#config-directory) is `.sandcastle/`, at the root of your repo. [`sandcastle init`](./cli.md#sandcastle-init) writes it, and the [Quick start](./quick-start.md#2-run-init) shows it being written. Which files you get depends on the [init template](./loops-tasks-and-timeouts.md#init-templates), [sandbox provider](./pieces-of-a-run.md#sandbox-provider) and [issue tracker](./loops-tasks-and-timeouts.md#issue-tracker) you choose.

Every file init writes is yours to edit. Sandcastle reads `.env` on its own. It reads the other files only where your main file or a [CLI](./cli.md) command names them. It writes `locks/`, `logs/` and `worktrees/`, and an empty [`.env`](#sandcastleenv) when a sandbox needs one mounted read-only.

## `.sandcastle/.env`

```bash
# KEY=value, one per line
CLAUDE_CODE_OAUTH_TOKEN=<your token>
GH_TOKEN=
```

The [environment variables](./environment-variables.md) the agent gets inside the sandbox. Create it by copying [`.sandcastle/.env.example`](#sandcastleenvexample). The `.gitignore` init writes keeps it out of git.

[`run()`](./run.md#run), [`createSandbox()`](./create-sandbox.md#createsandbox) and the sandboxes of [`createWorktree()`](./create-worktree.md#createworktree) read it each time they start ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)):

- Each `KEY=value` line declares a variable. Blank lines and lines starting with `#` are skipped.
- A value in matching single or double quotes loses them. Inside double quotes, `\n`, `\r`, `\t` and `\\` become the characters they stand for.
- A key with a value keeps it, even when your shell sets the same key.
- A key with an empty value takes its value from your shell's environment. A key still empty after that is left out.
- A variable your shell sets but this file doesn't declare never reaches the sandbox.
- A `.env` at your repo's root is not read.
- It must be a plain file: a symlink, a file with another hard link, or a `.sandcastle` that is a symlink fails the run.

Under the `head` [branch strategy](./where-commits-land.md#branch-strategy), a [bind-mount sandbox provider](./kinds-of-sandbox.md#bind-mount-sandbox-provider) mounts `.sandcastle/.env` read-only: the agent can read it, but can't write, remove, rename or replace it or the `.sandcastle` directory. The rest of `.sandcastle/` stays writable. When there is no `.sandcastle/.env`, Sandcastle first creates an empty one that only its owner can read, and leaves it in place; an empty file declares no variables.

## `.sandcastle/.env.example`

The variables the agent and the issue tracker you chose need, each with a comment saying where to get it ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). Init writes it with every value empty. Sandcastle never reads it. Copy it to [`.sandcastle/.env`](#sandcastleenv), and fill that in. It is safe to commit.

## `.sandcastle/.gitignore`

Keeps [`.env`](#sandcastleenv), [`locks/`](#sandcastlelocks), [`logs/`](#sandcastlelogs) and [`worktrees/`](#sandcastleworktrees) out of git ([Config directory](./pieces-of-a-run.md#config-directory)):

```text
.env
locks/
logs/
worktrees/
```

## `.sandcastle/main.mts`

The TypeScript file that runs Sandcastle: it imports `@ai-hero/sandcastle`, and calls [`run()`](./run.md) with the [agent provider](./pieces-of-a-run.md#agent-provider), [sandbox provider](./pieces-of-a-run.md#sandbox-provider) and [prompt template](./prompts.md#prompt-template) files you chose ([The pieces of a run](./pieces-of-a-run.md)). Run it with `npx tsx .sandcastle/main.mts`. Init names it `main.mts` so it runs as an ES module in any package. In a package whose `package.json` has `"type": "module"`, init names it [`main.ts`](#sandcastlemaints) instead.

## `.sandcastle/main.ts`

The same file as [`.sandcastle/main.mts`](#sandcastlemainmts), under the name init gives it when your `package.json` has `"type": "module"` ([The pieces of a run](./pieces-of-a-run.md)).

## `.sandcastle/prompt.md`

The [prompt template](./prompts.md#prompt-template) the `blank` and `simple-loop` templates pass as [`promptFile`](./run.md#runoptions).

## `.sandcastle/plan-prompt.md`

The [prompt template](./prompts.md#prompt-template) of the planner templates' first run, which picks the tasks that can be worked on in parallel.

## `.sandcastle/implement-prompt.md`

The [prompt template](./prompts.md#prompt-template) of each run that works on one task, in the `sequential-reviewer` and planner templates.

## `.sandcastle/review-prompt.md`

The [prompt template](./prompts.md#prompt-template) of the run that reviews a task's commits, in the `sequential-reviewer` and `parallel-planner-with-review` templates. It points the agent at [`.sandcastle/CODING_STANDARDS.md`](#sandcastlecoding-standardsmd).

## `.sandcastle/merge-prompt.md`

The [prompt template](./prompts.md#prompt-template) of the planner templates' last run, which merges each task's branch.

## `.sandcastle/CODING_STANDARDS.md`

Your project's coding standards, which the review prompt tells the agent to follow ([Init templates](./loops-tasks-and-timeouts.md#init-templates)). Init writes a starting point with the `sequential-reviewer` and `parallel-planner-with-review` init templates. Replace it with your own.

## `.sandcastle/Dockerfile`

The image [`docker()`](./sandboxes-docker.md#docker) runs the agent in, written by init when you choose Docker ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)). Build it with [`sandcastle docker build-image`](./cli.md#sandcastle-docker-build-image), and again after each change.

The one init writes starts from `node:<major>-bookworm`, and installs `git`, `curl`, `jq`, the issue tracker's tools and the agent's CLI. The major is your project's: the first of `package.json`'s `engines.node`, `.nvmrc` and `.node-version` that names a single Node major (such as `24`, `24.x`, `v24.1.0`, `^24` or `>=24 <25`) with a `bookworm` image, else `22`. When you edit it, keep:

- the non-root `agent` user, whose UID and GID come from the `AGENT_UID` and `AGENT_GID` build arguments;
- `git`, which the agent commits with;
- the issue tracker's CLI, such as `gh` for GitHub Issues;
- the agent's CLI, on the `PATH`.

Sandcastle mounts the repo, or its worktree, at `/home/agent/workspace`, and starts the agent there. Add your project's own tools, such as language runtimes and build tools, as you need them.

## `.sandcastle/Containerfile`

The image [`podman()`](./sandboxes-podman.md#podman) runs the agent in, written by init when you choose Podman. It has the same contents as [`.sandcastle/Dockerfile`](#sandcastledockerfile). Podman builds never pass `AGENT_UID` or `AGENT_GID`, so the `agent` user keeps UID and GID 1000. Build it with [`sandcastle podman build-image`](./cli.md#sandcastle-podman-build-image) ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

## `.sandcastle/SETUP_ISSUE_TRACKER.md`

Instructions for finishing the `custom` issue tracker, written when you choose it ([Issue tracker](./loops-tasks-and-timeouts.md#issue-tracker)). They cover the commands to list, view and close tasks, which the scaffold leaves out. Until those are filled in, every run fails on purpose.

## `.sandcastle/locks/`

Where a run on a named branch holds its worktree's lock while it uses the worktree, so a second run on that branch is refused ([What happens when two runs use the same branch?](./where-commits-land.md#branch-strategy)). Each file is named for its worktree's folder, and says which process holds it. Sandcastle deletes a lock when its run is done with the worktree, and a lock left by a process that has died. It is git-ignored.

## `.sandcastle/logs/`

Where a run writes its [run log](./run-logs.md#run-log) when you don't pass [`logging`](./run.md#loggingoption). Each file is named for the run's branch, and for its [`name`](./run.md#runoptions) when it has one. It is git-ignored.

## `.sandcastle/worktrees/`

Where Sandcastle creates the [worktrees](./where-commits-land.md#worktree) of the `merge-to-head` and `branch` [branch strategies](./where-commits-land.md#branch-strategy), and of [`createWorktree()`](./create-worktree.md#createworktree). When a sandbox starts, Sandcastle removes each folder here that git no longer lists as a worktree. It is git-ignored.
