# CLI

The `sandcastle` command ships with the package. Run it with `npx @ai-hero/sandcastle <command>`, or as `sandcastle` from a package script.

## `sandcastle init`

```bash
sandcastle init [--agent <name>] [--model <model>] [--sandbox <name>]
  [--issue-tracker <name>] [--template <name>] [--image-name <name>]
  [--create-label true|false] [--build-image true|false]
  [--install-template-deps true|false]
```

Scaffolds the [config directory](./config-directory.md) in the current directory, then offers to build the image. The [Quick start](./quick-start.md#2-run-init) walks through it with its default answers.

Init writes your project's own commands into the templates only where your `package.json` backs them:

- The `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks) installs dependencies with the package manager init detects: the `packageManager` field, then the lockfile, then npm. Without a `package.json`, the hook is empty.
- The prompts' verify step runs your `typecheck` and `test` scripts, only the ones that exist. With neither, the prompts have no verify step.

Init ends with its next steps and a prompt to paste into your own coding agent. The prompt names the files init wrote, and asks the agent to fit the install, the verify commands, the Dockerfile and the hooks to your project. With a `package.json`, the next steps add a `sandcastle` script and run it with your package manager. Without one, they run the main file with `npx tsx`.

Each choice comes from its flag, or init asks for it. Without a TTY, init asks nothing. Before it writes anything, it checks for every flag it would ask for, and fails with one error that names each missing flag.

Errors:

- `.sandcastle/` already exists, so init never overwrites your changes. It checks before it asks anything. Remove the directory to run init again.
- A flag names an agent, sandbox provider, issue tracker or template that doesn't exist. The error lists the ones that do.
- A flag is missing and there is no TTY.

### `--agent`

```bash
--agent claude-code|codex|copilot|cursor|opencode|pi
```

The [agent provider](./pieces-of-a-run.md#agent-provider) the main file calls. It also picks the agent logins in [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample) and the agent CLI the image installs. Init asks when it is omitted, with `claude-code` selected.

### `--model`

```bash
--model <model>
```

The model the main file passes to the [agent provider](./pieces-of-a-run.md#agent-provider), such as `claude-sonnet-4-6`. Defaults to the agent's default model. Init never asks for it.

### `--sandbox`

```bash
--sandbox bwrap|seatbelt|docker|podman
```

The [sandbox provider](./pieces-of-a-run.md#sandbox-provider) the main file calls. `docker` writes [`.sandcastle/Dockerfile`](./config-directory.md#sandcastledockerfile), and `podman` writes [`.sandcastle/Containerfile`](./config-directory.md#sandcastlecontainerfile). `bwrap` and `seatbelt` write neither. With `bwrap` or `seatbelt`, init checks your machine. It warns when the sandbox tool doesn't work yet, or when the agent's CLI isn't on your `PATH`. A CLI the sandbox won't run counts as missing: one in your home directory or an ancestor of it, a symlink into one of those, or, for `bwrap` on WSL2, one under `/mnt` or `/run/WSL`. Each warning names the command that fixes it, and init writes the files either way. Init asks when it is omitted, with your OS's native sandbox provider selected on Linux and macOS.

### `--issue-tracker`

```bash
--issue-tracker github-issues|beads|custom
```

Where the agent finds its tasks ([Issue tracker](./loops-tasks-and-timeouts.md#issue-tracker)). Init writes the tracker's commands to list, view and close tasks into the prompts. It writes the tracker's variables into `.sandcastle/.env.example`. `custom` writes [`.sandcastle/SETUP_ISSUE_TRACKER.md`](./config-directory.md#sandcastlesetup-issue-trackermd) in place of working commands. `beads` with `bwrap` or `seatbelt` writes a main file that mounts your `.beads/` at its host path, so the agent uses your own `bd`. `beads` with `docker` or `podman` writes an image that installs bd 1.3.4, and a main file that mounts your `.beads/` into every sandbox. Every sandbox opens your `.beads/` with that bd, so init warns when your host's bd is a different version, is missing, or fails `bd version`. Use bd 1.3.4 on the host too: once bd 1.3.4 has migrated the database, an older bd can no longer create issues in it. Init asks when it is omitted, with `github-issues` selected.

### `--template`

```bash
--template blank|simple-loop|sequential-reviewer|parallel-planner|parallel-planner-with-review
```

The [init template](./loops-tasks-and-timeouts.md#init-templates) to scaffold: the main file and its prompts. Init asks when it is omitted, with `blank` selected.

### `--image-name`

```bash
--image-name <name>
```

The name of the image init builds. Init also writes it into the main file, as the sandbox provider's `imageName` option. Defaults to `sandcastle:<repo-dir-name>`. A native sandbox provider has no image, so init ignores it there ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

### `--create-label`

```bash
--create-label true|false
```

Whether to create a `Sandcastle` label in the GitHub repo, with `gh`. Init creates it only after it writes the config directory, so a failed init leaves the repo on GitHub as it was. The init templates' prompts list only the issues that carry it ([Issue tracker](./loops-tasks-and-timeouts.md#issue-tracker)). With `false`, init removes that filter from the prompts. Init asks only with `--issue-tracker github-issues`.

### `--build-image`

```bash
--build-image true|false
```

Whether to build the image now, as [`sandcastle docker build-image`](#sandcastle-docker-build-image) or [`sandcastle podman build-image`](#sandcastle-podman-build-image) would ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)). With `false`, init prints the command to run later. Init ignores it for a native sandbox provider, which has no image. It ignores it for `--issue-tracker custom` too, whose image isn't ready to build.

### `--install-template-deps`

```bash
--install-template-deps true|false
```

Whether to install the host packages the init template's main file imports ([Init templates](./loops-tasks-and-timeouts.md#init-templates)). Only the planner init templates import one, [Zod](https://zod.dev). Init asks only when your `package.json` lacks it. It installs with the package manager your `packageManager` field or lockfile names, or with npm.

## `sandcastle docker build-image`

```bash
sandcastle docker build-image [--image-name <name>] [--dockerfile <path>]
```

Builds the Docker image from [`.sandcastle/Dockerfile`](./config-directory.md#sandcastledockerfile), with `.sandcastle/` as the build context. Run it after you change the Dockerfile ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

On Linux and macOS, it passes `--build-arg AGENT_UID=$(id -u)` and `AGENT_GID=$(id -g)`. The image's `agent` user then has your UID, so the files it writes stay yours.

Errors when there is no `.sandcastle/`, or no Dockerfile to build. When `.sandcastle/` holds a Containerfile instead, the error points at [`sandcastle podman build-image`](#sandcastle-podman-build-image).

### `--image-name`

```bash
--image-name <name>
```

The image to build. Defaults to `sandcastle:<repo-dir-name>` ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

### `--dockerfile`

```bash
--dockerfile <path>
```

A Dockerfile to build in place of `.sandcastle/Dockerfile`. With it, the build context is the current directory ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

## `sandcastle docker remove-image`

```bash
sandcastle docker remove-image [--image-name <name>]
```

Removes the Docker image ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

### `--image-name`

```bash
--image-name <name>
```

The image to remove. Defaults to `sandcastle:<repo-dir-name>` ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

## `sandcastle podman build-image`

```bash
sandcastle podman build-image [--image-name <name>] [--containerfile <path>]
```

Builds the Podman image from [`.sandcastle/Containerfile`](./config-directory.md#sandcastlecontainerfile), with `.sandcastle/` as the build context. Without a Containerfile, it builds `.sandcastle/Dockerfile`. Run it after you change the Containerfile ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

Errors when there is no `.sandcastle/`, or neither file to build.

### `--image-name`

```bash
--image-name <name>
```

The image to build. Defaults to `sandcastle:<repo-dir-name>` ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

### `--containerfile`

```bash
--containerfile <path>
```

A Containerfile to build in place of the one in `.sandcastle/`. With it, the build context is the current directory ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

## `sandcastle podman remove-image`

```bash
sandcastle podman remove-image [--image-name <name>]
```

Removes the Podman image ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).

### `--image-name`

```bash
--image-name <name>
```

The image to remove. Defaults to `sandcastle:<repo-dir-name>` ([Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image)).
