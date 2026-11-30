# CLI commands

## `sandcastle init`

Scaffolds the [config directory](./init.md#config-directory-sandcastle) and, for an image-based provider, offers to build the container image. This is the first command you run in a new repo.

The [Quick start](./quick-start.md#2-run-init) walks through init with its default answers.

Some answers change what init asks or writes:

- `--create-label` is asked only with GitHub Issues.
- `--install-template-deps` is asked only for a planner template, when your `package.json` lacks [Zod](https://zod.dev). Init installs it with the package manager named by your `packageManager` field or lockfile, or with npm.
- `--build-image` is asked only for Docker and Podman. It is skipped with the Custom issue tracker.
- Docker writes a `Dockerfile`, and Podman writes a `Containerfile`. Bubblewrap and Seatbelt write neither.
- Beads with Bubblewrap or Seatbelt writes a main file that mounts your `.beads/` at its host path. The agent then uses your own `bd`.

With Bubblewrap or Seatbelt, init checks your machine. It warns when the sandbox tool doesn't work yet, or when the agent's CLI isn't on your `PATH`. Each warning names the command that fixes it. Init writes the files either way.

Init fails when `.sandcastle/` already exists, so it never overwrites your changes. It checks after you answer its questions.

Each question init asks has a flag below. When stdin is not a TTY, init checks every flag it would otherwise ask for before it writes anything. It fails with one error that names every missing flag.

| Option                    | Required | Default                      | Description                                                                                                            |
| ------------------------- | -------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `--image-name`            | No       | `sandcastle:<repo-dir-name>` | Image name to build, also passed as `imageName` to the scaffolded main file's sandbox                                  |
| `--agent`                 | No       | Asked interactively          | Agent to use (`claude-code`, `pi`, `codex`, `cursor`, `opencode`, `copilot`)                                           |
| `--model`                 | No       | Agent's default model        | Model to use (e.g. `claude-sonnet-4-6`). Defaults to agent's default                                                   |
| `--sandbox`               | No       | Asked interactively          | Sandbox provider to use (`bwrap`, `seatbelt`, `docker`, `podman`)                                                      |
| `--template`              | No       | Asked interactively          | Template to scaffold (e.g. `blank`, `simple-loop`)                                                                     |
| `--issue-tracker`         | No       | Asked interactively          | Issue tracker to use (`github-issues`, `beads`, `custom`)                                                              |
| `--create-label`          | No       | Asked interactively          | `true` / `false` — whether to create the `Sandcastle` GitHub label (only with `--issue-tracker github-issues`)         |
| `--build-image`           | No       | Asked interactively          | `true` / `false` — whether to build the sandbox image now (ignored with `--issue-tracker custom` or a native provider) |
| `--install-template-deps` | No       | Asked interactively          | `true` / `false` — whether to install template host deps (e.g. `zod` for the planner templates)                        |

## `sandcastle docker build-image`

Rebuilds the Docker image from an existing `.sandcastle/` directory. Use this after modifying the Dockerfile. On Linux/macOS, the build automatically passes `--build-arg AGENT_UID=$(id -u)` and `AGENT_GID=$(id -g)` so the image's `agent` user matches the host UID — this prevents permission errors on image-built files without runtime chown.

| Option         | Required | Default                      | Description                                                                       |
| -------------- | -------- | ---------------------------- | --------------------------------------------------------------------------------- |
| `--image-name` | No       | `sandcastle:<repo-dir-name>` | Docker image name                                                                 |
| `--dockerfile` | No       | —                            | Path to a custom Dockerfile (build context will be the current working directory) |

## `sandcastle docker remove-image`

Removes the Docker image.

| Option         | Required | Default                      | Description       |
| -------------- | -------- | ---------------------------- | ----------------- |
| `--image-name` | No       | `sandcastle:<repo-dir-name>` | Docker image name |

## `sandcastle podman build-image`

Builds the Podman image from an existing `.sandcastle/` directory. Use this after modifying the Containerfile.

| Option            | Required | Default                      | Description                                                                          |
| ----------------- | -------- | ---------------------------- | ------------------------------------------------------------------------------------ |
| `--image-name`    | No       | `sandcastle:<repo-dir-name>` | Podman image name                                                                    |
| `--containerfile` | No       | —                            | Path to a custom Containerfile (build context will be the current working directory) |

## `sandcastle podman remove-image`

Removes the Podman image.

| Option         | Required | Default                      | Description       |
| -------------- | -------- | ---------------------------- | ----------------- |
| `--image-name` | No       | `sandcastle:<repo-dir-name>` | Podman image name |
