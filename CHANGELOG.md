# @ai-hero/sandcastle

## 0.21.1

### Patch Changes

- b162f6e: Under the `head` branch strategy, a container sandbox (`docker()`, `podman()`) no longer mounts the repo's `.git` a second time at its host path: the repo mount already carries it. The same `.git` at two paths made Claude Code hang at startup on Docker 29.4.3, so `run()` never got past "Agent started" (#868). When the repo is a linked worktree, the main repo's `.git` is still mounted where its `.git` file points.

## 0.21.0

### Minor Changes

- c0cc86b: A run that fails after its agent started a session, such as on a usage limit or an idle timeout, now captures that session to the host. The error carries its id as `sessionId`, and the host path as `sessionFilePath`, so the next run can continue it: `run({ ..., resumeSession: error.sessionId, maxIterations: 1 })`. Both are absent when there was no session to capture, or the capture failed.
- dff9fb9: The `file` logging option takes `timestamps: true`, which starts every line of the run log with a UTC ISO-8601 timestamp (`new Date().toISOString()`), so you can tell when each line was written and how long each step took. A line the agent streams in several chunks is stamped once, when its first chunk is written. It works with `run()`, `createSandbox()` and `createWorktree()` runs, and with `verbose: true`. It defaults to `false`, and without it the run log is unchanged; terminal output is unaffected (#935).

### Patch Changes

- 1dc34ce: When an agent exits with a non-zero code, the `AgentError` message now starts with the error the agent itself reported, followed by its stderr. Before, any stderr replaced that error, so a harmless warning hid the cause: Claude Code's "Ignoring 1 permissions.allow entry … this workspace has not been trusted" was shown in place of "Not logged in · Please run /login".
- e9efea5: On Windows, `copyToWorktree` no longer fails every path with `CopyToWorktreeError: spawn cp ENOENT`. It copied with `cp`, which Windows doesn't have; there it now copies with Node's `fs.cp` instead, with the same behaviour: missing paths are skipped, a directory is merged into one that already exists in the worktree, missing parent directories are created, and `timeouts.copyToWorktreeMs` still stops the copy. macOS and Linux still use `cp` with copy-on-write (#876).
- 1aa21db: The notice that a run kept its worktree ("Run succeeded but worktree has uncommitted changes at …", with its review and clean-up commands) now goes through the run's display, so in log-to-file mode it is written to the run log instead of straight to stderr, where a caller that only reads the log never saw it. In terminal mode it still shows in the terminal (#931).
- 78dd027: `createSandbox()` and `worktree.createSandbox()` now honour each `onSandboxReady` hook's `timeoutMs`, as `run()` does: a hook that runs past it (60 s by default) is killed, the sandbox that just started is closed, and the call rejects with the same timeout error `run()` gives. A hung setup command, such as a stuck `npm install`, used to block sandbox creation forever. A sandbox hook that times out in `run()` is now killed too, where it used to run on until the sandbox closed. When the failed `createSandbox()` had reopened a worktree with uncommitted changes, that worktree is now kept instead of removed. Host `onSandboxReady` hooks now run in parallel there too, as in `run()` (#907).
- 2311bc7: A reused worktree's `git fetch` from `origin` now has its own time limit: a third of `timeouts.worktreeCreationMs`, at most 10 s. An origin that accepts the connection and never answers (a dropped VPN, a stalled proxy) used to hang the fetch until worktree creation failed with `WorktreeTimeoutError`. Now git, and anything it started, is stopped when the limit runs out, and the worktree is reused as it is, with the usual warning that it may be behind `origin/<branch>` (#1876).
- 8c95767: Security: `.sandcastle/.env` is now read only as a plain file. A run fails with a clear error when it is a symlink, has a second hard link, is not a regular file, or sits in a `.sandcastle` directory that is a symlink. Under the `head` branch strategy, a bind-mount sandbox (`docker()`, `podman()`, `bwrap()`, `seatbelt()`) can no longer write, remove, rename or replace `.sandcastle/.env` or the `.sandcastle` directory; the rest of `.sandcastle` stays writable. When there is no `.sandcastle/.env`, an empty one, readable by its owner only, is created for the sandbox's lifetime and left in place. `seatbelt()` now makes a `DEVELOPER_DIR` readable only when it comes from your shell's environment or `seatbelt({ env })`, not from `.sandcastle/.env`.
- 2581ce9: A branch's worktree now belongs to one run at a time. Two runs that opened the same branch used to share one worktree, and the first run's clean `close()` then deleted it under the second (#1923). Now `run()`, `interactive()`, `createSandbox()` and `createWorktree()` take a lock in `.sandcastle/locks/` when they open a branch's worktree, and a second open while it is held, from this process or another, fails at once with "Worktree is in use by process <PID>". The lock is released when the run ends or the handle is closed, whether the worktree is removed or kept. A lock left by a process that has died is cleared, and the open goes ahead. `sandcastle init` now git-ignores `.sandcastle/locks/`.
- e8c75ba: A `git worktree prune` inside a `docker()` or `podman()` sandbox no longer breaks the repo's worktrees on the host (#854). The sandbox mounts its worktree at `/home/agent/workspace`, but each worktree's record in `.git/worktrees` names the worktree's path on the host, which the sandbox doesn't have. So git in the sandbox took every worktree for a deleted one. `git worktree prune` deleted what it could of their records through the writable `.git` mount (the index, at least), and the host then saw a worktree with every file staged for deletion, which the sandbox's teardown left behind. `git worktree repair` failed, or before 0.14.2 rewrote the record to `/home/agent/workspace/.git`, after which the host's `git worktree` commands failed with "is not a working tree". Now, inside the sandbox, each record's `gitdir` names a path git finds there: `/home/agent/workspace` for the sandbox's own worktree, and a stand-in under `/.sandcastle-other-worktrees` for each other one, which keeps its branch checked out. The files on the host don't change. `bwrap()` and `seatbelt()` mount every path at its host path, so they were never affected.

## 0.20.0

### Minor Changes

- ce0c436: Add `cloudflare()`, an isolated sandbox provider that runs the agent in a Cloudflare Sandbox. It talks over HTTP to the Sandcastle bridge, a Worker you deploy once to your Cloudflare account from `cloudflare-bridge/`, so it needs no SDK. Commands run detached in the Container, and a dropped connection reconnects and streams the output from where it stopped. Set `CLOUDFLARE_SANDBOX_URL` and `CLOUDFLARE_SANDBOX_TOKEN`, or pass the `url` and `token` options.
- c258a1d: `createSandbox()` takes `branchStrategy: { type: "head" }` with a bind-mount sandbox provider or `noSandbox()`, as `run()` does. The sandbox works directly in `cwd`, which can be a linked git worktree you created: no worktree or branch is created, and commits land on the branch `cwd` has checked out. `close()` stops the sandbox and never removes or resets `cwd`. Isolated sandbox providers, `branch`, `baseBranch` and `copyToWorktree` are rejected under head. The options type is the new `CreateHeadSandboxOptions`; calls that pass `branch` work as before.
- e6ec1e2: `sandbox.exec()` takes a `signal`, an `AbortSignal` that cancels the command. Aborting it kills the command and every process it started, background ones included, then `exec()` rejects with the signal's reason. A signal that is already aborted starts nothing, and aborting after `exec()` settles does nothing. Every built-in sandbox provider supports it, and each provider handle's `exec` takes the same `signal`, so a custom sandbox provider can support it too.
- 2a98cb6: A Claude Code session that stops at `maxTurns` or `maxBudgetUsd` no longer fails the run. Claude Code exits with code 1 at either limit, and `run()` used to reject with an `AgentError`. Now the iteration ends without the completion signal, its commits stay on the branch, and the next iteration starts in a fresh context, up to `maxIterations`. A completion signal output before the limit still ends the run, and any other non-zero exit still fails it.

  Each `IterationResult` now has a `stopReason`: `"completion-signal"`, `"max-turns"`, `"max-budget"` or `"exited"`. A Claude Code failure whose final result is `null` now names Claude Code's `errors` in the `AgentError` message, in place of the raw stream line.

- e5ebec2: `timeouts.promptExpansionMs` sets how long each shell expression of a prompt template may run (default 30 seconds, as before). A shell expression that needs longer, such as one that waits out a rate limit, used to fail the run with `PromptExpansionTimeoutError` and the limit could not be raised. Past the configured limit it still fails fast with that error, whose `timeoutMs` is now the configured value. `run()`, `interactive()`, `createSandbox()` and `createWorktree()` all take it, and a zero, negative or `NaN` value is rejected at entry like the other `timeouts` keys.
- 5a87657: Add `vibe()`, an agent provider for Mistral Vibe, and `sandcastle init --agent vibe`. It runs `vibe -p --output streaming` with the prompt on stdin, logs in with `MISTRAL_API_KEY`, and supports session resume but not session fork. Vibe streams no token counts per model call, so its iterations have no `usage` or `contextWindow`.
- 889783f: `timeouts.worktreeCreationMs` sets how long creating the worktree may take (default 30 seconds, as before). Creating a worktree checks out the whole source branch, which can take longer than 30 seconds on a slow disk or in a repo with large files, and until now the limit could not be raised. It also bounds the prune of stale worktrees that runs first. `run()`, `interactive()`, `createSandbox()` and `createWorktree()` all take it.

### Patch Changes

- 458aefe: `AgentError` now lists the commits the run made before the agent failed, as `commits`. An agent can commit and then have its stream report an error (pi exits 0 after a dropped connection, for example); the work was on the branch, but the error didn't say so. `AgentError` is now exported, so `error instanceof AgentError` matches it. A failed merge-to-head run still skips the merge, so your current branch is unchanged.
- c397720: `sandcastle init --issue-tracker beads` now pins bd 1.3.4 in the scaffolded Dockerfile or Containerfile, up from 1.3.2, and no longer installs `dpkg-dev` and `libicu72` or symlinks ICU 72 libraries as 74. bd's release binaries link only against libc, so the image never needed them. Upgrade the host's bd to 1.3.4 too: init warns when it differs.
- 431582a: Security: fixes a case where a sandboxed agent could cause Sandcastle to modify or delete host files outside the sandbox (`bwrap()`). Upgrade.
- fed4767: `bwrap()` no longer fails to run commands once another worktree of the same repo is removed (a sibling run finishing, say) with `bwrap: Can't find source path <repo>/.git/worktrees/<other>`. The read-only mounts that guard other worktrees' git files are now optional: `bwrap()` skips one whose path has gone, and every bind-mount provider drops one that is gone by the time the sandbox starts. The sandbox's own worktree's git files stay required. A custom bind-mount provider sees these as `optional: true` in `BindMountCreateOptions.mounts`.
- 9ad2580: `docker()` and `podman()` containers no longer outlive the process that started them, even if the process alone is killed (`SIGKILL`, the OOM killer, a crash, a closed terminal). Before, such a process left its container running for good, along with any agent still working inside it. Now each sandbox starts a small watcher process on the host before its container (`sh`, or `node` on Windows), which removes the container once your process is gone. The watcher exits when the sandbox closes, and never keeps your process alive. If the whole service or job is killed (a systemd unit stopped with `SIGKILL`, a killed CI job), the watcher goes with it and the container can be left behind: list leftovers with `docker ps -a --filter name=sandcastle-` (or `podman ps -a …`) and remove them with `rm -f`.
- c93a3ba: Bump the default Claude Code model from `claude-opus-4-8` to `claude-opus-5-5`. The new default applies to the `DEFAULT_MODEL` constant, the `claude-code` agent entry surfaced by `sandcastle init`, and the scaffolded templates (`blank`, `parallel-planner`, `parallel-planner-with-review`, and the `simple-loop` comment). Passing an explicit model to `claudeCode(...)` is unaffected.
- 3a0debe: `docker()` and `podman()` no longer put a sandbox's dynamic-loader variables (`LD_PRELOAD`, `LD_LIBRARY_PATH`, `LD_AUDIT` and the rest of `LD_*`, and `DYLD_*`) in the environment of the host's `docker` / `podman` process, where they changed which libraries the CLI itself loaded. Like the other variables the CLI reads, a value that differs from the host's goes on the `docker run` / `podman run` command line as `-e KEY=value`, and the CLI keeps the host's value, or none. The container still gets the sandbox's value.
- 89d533a: `e2b()` now names Sandcastle in the `User-Agent` of E2B API requests, as `ai-hero-sandcastle/<version>`, so E2B can count sandboxes started by Sandcastle. The E2B SDK stores this process-wide, so your own E2B calls in the same process carry it too; a `User-Agent` passed in `headers` replaces it.
- 431582a: Security: fixes a case where a sandboxed agent could cause Sandcastle to run a program, or read or write host files, named in the repository's config (every sandbox provider). Upgrade.
- 2a7299c: `docker()` and `podman()` say why they couldn't check for the image, instead of reporting every failure as "Image '…' not found locally. Build it first…". When the engine can't be reached or its CLI isn't installed, the error says so. Any other failure includes the engine's own message. An image that really is missing keeps the old message.
- ce85b0a: `sandcastle init` with `--sandbox bwrap` or `--sandbox seatbelt` now warns that the agent CLI is missing when the only copy on your PATH is one the sandbox won't run: under `/mnt` or `/run/WSL` (bwrap() on WSL2), in your home dir or one of its ancestors, or a symlink into one of those. Before, init said nothing and the first run failed inside the sandbox.
- 0798d9d: `sandcastle init --image-name <name> --issue-tracker beads` now passes both the image name and the Beads `sandboxOptions` to every sandbox provider call in the main file. Before, the main file declared `sandboxOptions` but never used them, so no sandbox got the host's `.beads/`.
- 4cbf344: `sandcastle init --issue-tracker beads` no longer says "bd isn't on your PATH" when the host's `bd` is on the PATH but `bd version` fails. It now says `bd version` failed, and shows what bd printed.
- 6d1afe5: `sandcastle init` now writes a Dockerfile or Containerfile on your project's Node major, read from `package.json`'s `engines.node`, `.nvmrc` or `.node-version` (`"24.x"` gives `FROM node:24-bookworm`). A version that names no single major, such as `>=20`, `lts/*` or `node`, keeps the default, `node:22-bookworm`.
- faddb21: A `run()` whose agent finished no longer rejects when git then fails to remove its worktree (for example, a worktree locked with `git worktree lock`). It resolves with its output, commits and session as usual, keeps the worktree, prints why, and sets `preservedWorktreePath`. A failed run in the same spot now rejects with its own error, carrying `preservedWorktreePath`.
- 2f32193: `sandcastle init` and the docs now name Claude models by alias rather than by dated model ID, so they keep up with new Anthropic releases. For Claude Code, init writes `opus` (and the templates use `sonnet` and `haiku`). For Pi, init writes `anthropic/sonnet`, which Pi resolves to the newest Sonnet in its model catalog. GitHub Copilot CLI accepts no aliases, so init's Copilot default moves from `claude-sonnet-4.5`, which Copilot no longer serves, to `claude-sonnet-5.5`. Passing an explicit model is unaffected.
- 431582a: Security: fixes a case where a sandboxed agent could cause Sandcastle to read, modify or create host files outside the sandbox (`bwrap()`, `seatbelt()`). Upgrade.
- aa51115: `podman()` removes its container after Ctrl+C even when `podman rm` takes longer than 5 seconds, as it can under load. The removal used to be cut off after 5 seconds, leaving the container `Exited` until you removed it by hand. Sandcastle still waits at most 5 seconds before exiting, then hands the removal to a detached `podman rm` that finishes in the background.
- af3ead9: `cursor()`, `opencode()` and `copilot()` now pass the prompt to the agent on stdin, as `claudeCode()`, `codex()` and `pi()` already do. A prompt on the command line failed before the agent started when it was too large (OpenCode's `spawn E2BIG` past 128 KiB, and a 120 KiB limit on Cursor and Copilot, now gone), and on Windows with `noSandbox()` whenever it had a newline, because npm's `.cmd` shims run under cmd.exe.
- 9d2e03f: Prompt arguments substituted inside a `` !`command` `` shell expression are now quoted for the shell, so a value with spaces, quotes, `$` or newlines reaches the command as exactly one argument instead of being split or breaking the command. Plain values (issue numbers, branch names, paths) and substitution outside shell expressions are unchanged. A shell expression whose whole command is a placeholder (`` !`{{COMMAND}}` ``) now runs the value as one quoted word; write the command in the prompt file instead.
- 181c1fd: Updates the bundled undici (to 7.30.5) and effect (to 3.22.6) to versions with known security fixes. They are bundled into the package, so dependency audits can't see them.
- c0bfa41: When a reused worktree can't be fast-forwarded from `origin`, Sandcastle now says why. A fetch that fails on the network, on authentication or on a bad remote URL is a warning that carries git's error and says the worktree may be behind `origin/<branch>`. So is a branch that has diverged from `origin`. A repo with no `origin`, and a branch not pushed yet, stay plain log lines, each saying which it was. The worktree is still reused as before, so offline runs keep working.
- 7df06e4: With the merge-to-head branch strategy, `RunResult.commits` lists only the agent's commits, even when the host's branch gains commits while the agent runs. It used to also list those host commits and the merge commit.
- 431582a: Security: fixes a case where a sandboxed agent could cause Sandcastle to modify or delete host files outside the sandbox (`seatbelt()`). Upgrade.
- 431582a: Security: fixes a case where a sandboxed agent could cause Sandcastle to modify host files outside the sandbox (session capture for `claudeCode`, `codex`, `copilot`, `cursor`, `opencode`, `pi` and `vibe`). Upgrade.
- 5a704e2: A command that exits without reading all its stdin no longer crashes the host process with an unhandled `write EPIPE` (`write EOF` on Windows) in `docker()`, `podman()` and `noSandbox()`. Its exit code and output decide the result, as for any other command. If its stdin can't be delivered for any other reason, the `exec` rejects and says why.
- c0e51d5: Editor hover text is shorter: each export's TSDoc is now a one-line summary plus a link to its entry in the Sandcastle reference on aihero.dev.
- c37c515: Fix Docker on Windows failing with "too many colons" when started from a linked git worktree (one whose `.git` is a file). A sandbox on a new worktree also mounted the host's own `.git` file, at its Windows path, which Docker rejects. That mount is now left out in `run()`, `createSandbox()`, `interactive()` and `createWorktree()`; the sandbox never needed it.
- fbdc1d2: On Windows, a sandbox on a new worktree no longer fails to start with Docker's "too many colons" error when the repo path is spelled in a different case from git's, such as the lowercase drive letter (`c:\repo`) VS Code's terminal gives. The repo's `.git` directory is now recognised whatever its case, and mounted where the sandbox expects it.
- 6d4caf7: On Windows, a `cwd` spelled with an 8.3 short name (`C:\Users\RUNNER~1\...`, as the GitHub Actions runner's temp dir is) now names the same repo and worktrees as its long name. Before, creating a worktree from the short spelling could delete another live worktree under `.sandcastle/worktrees/`, with its uncommitted files, as if it were left behind; it also refused to reuse a branch's own worktree, and refused to run git in a worktree it had just made ("Refusing to run git on the host"). Sandcastle now resolves host paths to their long names, as git prints them, so a worktree's path is always the long spelling, and so is the directory a Claude Code session is stored and resumed under.
- 431582a: Security: fixes a case where a sandboxed agent could cause Sandcastle to modify or delete host files outside the sandbox (`docker()`, `podman()`, `bwrap()`, `seatbelt()`, custom bind-mount providers). Upgrade.

## 0.19.0

### Minor Changes

- cd1e397: `docker()` and `podman()` take `runArgs`, extra flags for `docker run` / `podman run` that Sandcastle has no option for. They go after Sandcastle's own flags and before the image, so `docker({ runArgs: ["--security-opt", "no-new-privileges", "--init"] })` hardens the container without new options. A flag Sandcastle sets itself or has an option for (`-e`, `-v`, `--user`, `--network`, `--name`, `-d` and the like, plus `--userns` and `--entrypoint` on Podman) throws when the provider is made, naming the option to use instead.
- b79a61c: `sandcastle init` no longer assumes every project uses npm. It writes the sandbox install hook only when the project has a `package.json`, with the package manager it detects (`pnpm install`, `yarn install`, `bun install` or `npm install`). The prompts' verify step runs the project's `typecheck` and `test` scripts only when `package.json` has them, and only the ones it has, with the same package manager. Without a `package.json`, init writes no install hook and no verify step, so a non-Node project no longer fails on a missing `package.json`.

  Init now ends by printing a short prompt to paste into your own coding agent, which fits the generated files (install, verify commands, Dockerfile and hooks) to your project.

- b4ccd24: The isolated sandbox providers take the installed SDK's own create options, minus the keys Sandcastle sets itself, so their types follow the SDK version you install.
  - **`vercel()`** takes every `Sandbox.create()` param of the installed `@vercel/sandbox` (`image`, `source`, `resources`, `ports`, `timeout`, `networkPolicy`, `region`, `tags`, `mounts`, …) instead of a hand-copied subset. It no longer sends `runtime`, which `@vercel/sandbox` 5.0.0 removed: use `image` (on 4.x and earlier, `runtime` still passes through as the SDK's own param). The `template` and `timeoutMs` aliases are gone: use `image` (or `runtime` before 5.x) and `timeout`. Passing either throws at construction, naming the param to use. `persistent` still defaults to `false`. The peer range is now `>=2.0.0 <6.0.0` (was `>=1.0.0`), so `@vercel/sandbox` 5.x is supported and 1.x is not.
  - **`sprites()`** gains `create`, passed to `createSprite()`: `config: { ramMB, cpus, region, storageGB }`, `labels`, `urlSettings`, `waitForCapacity`, `runtime`.
  - **`e2b()`**, **`modal()`** and **`daytona()`** throw at construction when a key their types omit is set anyway (from untyped code), naming the option to use: `envs` and `lifecycle` on `e2b()`, `create.env` and `create.timeoutMs` on `modal()`, `create.envVars` on `daytona()`. `modal()` exports `ModalCreateOptions`, `daytona()` `DaytonaCreateOptions`, `sprites()` `SpritesCreateOptions` and `vercel()` `VercelCreateOptions`.

  **Behaviour change: env precedence on `modal()` and `daytona()`.** The provider's `env` option is now the only way to set the sandbox's env; the SDK's own env key is no longer accepted. The sandbox env is now exactly the env every provider gets: the keys declared in `.sandcastle/.env`, overridden by the provider's `env`, overridden by the agent provider's `env` (a key in both provider `env`s is an error, as before).
  - `modal()`: `create.env` used to be merged last, over all of that, so a key in `create.env` won over the same key in `.sandcastle/.env`, in `modal({ env })` (and the `IS_SANDBOX=1` it defaults), and in the agent provider's `env`. `create.env` is now a type error and throws at construction. Move those variables to `modal({ env })`: there they still win over `.sandcastle/.env` and `IS_SANDBOX`, but no longer over the agent provider's `env`, and a key in both throws.
  - `daytona()`: `create.envVars` used to be merged last the same way, and won over `.sandcastle/.env`, `daytona({ env })` and the agent provider's `env`. `create.envVars` is now a type error and throws at construction. Move those variables to `daytona({ env })`, with the same result as for `modal()`.

### Patch Changes

- 14cd9e4: Hardening: `docker()` and `podman()` no longer put env values on the `docker run` / `podman run` command line. Each variable is passed as `-e KEY`, and its value reaches the container through the engine CLI's own environment. Variables the CLI reads itself (such as `HOME`, `PATH`, `DOCKER_*` and proxy settings) still go on the command line when the sandbox's value differs from the host's, so the CLI keeps using the host's configuration. So do empty values, and, on Windows, a variable whose name differs only in case from an earlier one.
- 2e4cf54: `sandcastle init`'s next steps no longer tell a project without a `package.json` to add a `sandcastle` script to it. They say to start the agent with `npx tsx .sandcastle/main.mts` instead. With a `package.json`, they still add the script and run it with the detected package manager.

## 0.18.0

### Minor Changes

- 941b1f9: `claudeCode()` takes `config`: any key of Claude Code's `settings.json` as a typed object, such as `permissions` or `hooks`. Its type, `ClaudeCodeConfig` (exported), is generated from `interface Settings` in `@anthropic-ai/claude-agent-sdk` 0.3.334 (Claude Code 2.1.334), and keeps upstream's index signature so newer keys still type-check. It rejects the keys Sandcastle sets from its own options (`model`, `effortLevel`, `env`, `permissions.defaultMode`: use the model argument, `effort`, `env` and `permissionMode`), and throws if one is set anyway. It reaches every print command (each iteration, `resume()` and `fork()`) as Claude Code's `--settings '<json>'`, after Sandcastle's own flags and before `extraArgs`; Claude Code merges it over the user's and the project's settings. A `--settings` in `extraArgs` replaces it wholesale.
- 941b1f9: `codex()` takes `config`: any key of Codex's `config.toml` as a typed, nested object, such as `developer_instructions` or `mcp_servers`. Its type, `CodexConfig` (exported), is generated from the `config-schema.json` of Codex 0.173.0, so your editor completes and checks every key; it leaves out the keys Sandcastle sets itself (`model`, `model_reasoning_effort`, `approval_policy`, `sandbox_mode`, `approvals_reviewer`), and throws if one is set anyway. Each value reaches `codex exec`, `codex exec resume` and `codex exec fork` as a `-c key=<TOML>` override, after Sandcastle's own flags and before `extraArgs`.
- 941b1f9: `opencode()` takes `config`: any key of OpenCode's `opencode.json` as a typed object, such as `permission`, `agent` (with each agent's `steps` cap) or `mcp`. Its type, `OpenCodeConfig` (exported), is generated from `@opencode-ai/sdk` 1.19.6 (OpenCode 1.19.6), so your editor completes and checks every key; it leaves out the keys Sandcastle sets itself (`model` and `default_agent`: use the model argument and `agent`), and throws if one is set anyway. Sandcastle sends it as JSON in `OPENCODE_CONFIG_CONTENT` on every print command (each iteration, `resume()` and `fork()`, not `interactive()`), and OpenCode deep-merges it over the repo's own `opencode.json`. Passing both `config` and `env.OPENCODE_CONFIG_CONTENT` throws.

## 0.17.0

### Minor Changes

- 7c61dad: Every agent provider takes `extraArgs`: more CLI arguments for the agent's non-interactive command, as an array or a function Sandcastle calls each time it starts the agent. Each argument is shell-quoted and added after Sandcastle's own flags (before `--` and the prompt for `cursor()` and `opencode()`). `claudeCode()` also takes `maxBudgetUsd` and `maxTurns`, which map to Claude Code's `--max-budget-usd` and `--max-turns`.

### Patch Changes

- 64fa506: Bring three agent option value lists up to date with their CLIs:
  - `claudeCode`'s `permissionMode` accepts `"manual"` (Claude Code 2.1.334 lists it; older builds such as 2.1.100 reject it).
  - `pi`'s `thinking` accepts `"max"` (pi 1.x; pi 0.73.1 warns and falls back to its default).
  - `copilot`'s `effort` accepts `"none"`, `"minimal"`, `"xhigh"` and `"max"` as well as `"low"`, `"medium"` and `"high"`, and is now passed as `--reasoning-effort`. Current Copilot keeps `--effort` only as a hidden alias; both spellings have parsed since Copilot 1.0.10. The newer levels need a newer Copilot (`none` and `max` from 1.0.60, `minimal` from 1.0.80), and which ones work depends on the model.

- a1c5433: Fix `codex({ approvalsReviewer: "auto_review" })` on current Codex CLIs. The provider passed `-a on-request -s danger-full-access`, but `codex exec` rejects `-a` (a top-level `codex` option since Codex 0.145), and `codex exec resume`/`fork` reject `-s` too, so every auto-review run exited with code 2. It now sets the approval policy and sandbox with `-c approval_policy="on-request" -c sandbox_mode="danger-full-access"`, which fresh runs, resume and fork all accept.

## 0.16.1

### Patch Changes

- c124644: `mktemp` now works inside `seatbelt()`. macOS's `mktemp` ignores `TMPDIR` and makes its file in your user temp dir, which the sandbox can't write, so `mktemp`, `mktemp -d` and `mktemp -t foo` failed with `mkstemp failed on /var/folders/…: Operation not permitted`, and so did tools that call it, like hk's builtins. `seatbelt()` now puts a small `mktemp` first on the sandbox's `PATH`, read-only to the sandbox: when a call names neither a dir (`-p`, `--tmpdir`) nor a template, it adds `-p "$TMPDIR"`; otherwise it runs `/usr/bin/mktemp` unchanged. A call to `/usr/bin/mktemp` by its full path skips it; give that call `-p "$TMPDIR"`. Thanks to @CallumKerson for the report, the diagnosis and the shim.

## 0.16.0

### Minor Changes

- 4e4f50a: `seatbelt()` takes a new `fsevents` option. With `fsevents: true`, a sandbox may use FSEvents, so watching a folder (`fs.watch` on a directory, recursive watch mode in test runners and dev servers) works in it. It's off by default, because it also lets the sandbox see the names of files outside its readable paths, and when they change. Without it, those watchers fail at once; use a polling watcher instead. Any value other than a boolean throws at construction.

### Patch Changes

- acd33a2: The `.git/commondir` that Sandcastle creates in the main repo, so it can mount it read-only in bind-mount worktree mode, now holds `./` instead of `.`. libgit2 resolves a bare `.` against the process's working directory, so tools built on it (pygit2, git2-rs and others) failed to open the main checkout with "Repository not found at .". A `commondir` holding just `.`, written by Sandcastle 0.14.2 to 0.15.0, is rewritten as `./` the next time a sandbox starts; any other contents are left alone. Thanks to @CallumKerson for the report.
- 936babb: `sandcastle init` now checks for an existing `.sandcastle/` before it asks anything or changes anything. Before, it created the "Sandcastle" GitHub label first, so a failed init still changed the repo on GitHub. The label is now created only after the scaffold is written.
- fd3f6f7: Session capture and resume now work with OpenCode v2 (`@opencode/cli`). v2 moved `opencode export` and `opencode import` under `opencode session`, so capture failed after a successful run. Sandcastle now checks `opencode --version` in the sandbox and runs `opencode session export` / `opencode session import` with `--standalone` on v2, and the old commands on v1.
- fcd7d6d: Preserve the worktree when the status check fails. Cleanup after `run()`, `interactive()`, `Sandbox.close()` and `Worktree.close()` used to treat a worktree as clean when `git status` failed, and removed it. Now it keeps the worktree, its uncommitted changes and (for merge-to-head) its temp branch, warns with git's error and the path, and returns the path as `preservedWorktreePath`.
- adbad77: `run()`, `interactive()`, `createSandbox()` and `createWorktree()` (and the methods on the handles they return) now reject with Sandcastle's own error, not one wrapped in Effect's `FiberFailure`. So `err instanceof CwdError` and `err instanceof SyncOutPathError` now work. Before, they were always false.

## 0.15.0

### Minor Changes

- 3085db6: `seatbelt()` takes a new `machServices` option: `{ register?: string[]; lookup?: string[] }`, the extra Mach services a sandbox may register or look up. A name ending in `*` is a prefix. A bare `"*"`, or a name with quotes, parens or whitespace, throws at construction. It is off by default, so the default profile is unchanged. It widens Mach IPC only, and the container-engine, XPC and git-control-file denies still come after it. Headless Chromium (Playwright, Puppeteer, `chrome-headless-shell`) used to fail with `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.<pid>: Permission denied (1100)`. It now starts with `machServices: { register: ["org.chromium.*"], lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"] }`, a readable browser and `--no-sandbox`. Thanks to @adamburmister for the report and the minimal rules.
- c360b74: `seatbelt()` takes a new `network` option: `"host"` (the default, the same as before) or `"none"`. With `"none"`, a sandbox gets no IP traffic at all: it can't open outbound connections, accept inbound ones or bind a port, not even on the host's `localhost`, which a Seatbelt sandbox shares. Unix sockets are unchanged. Any other value throws at construction.

### Patch Changes

- 454cabd: `wt.interactive()` and `sandbox.interactive()` are deprecated, with their option and result types: they are unsupported and will be removed in a future minor release.
- 56ee782: `interactive()` is deprecated: it is unsupported and will be removed in a future minor release.
- f232f98: Security: `seatbelt()` now denies the Podman machine API socket, like Docker's.

## 0.14.2

### Patch Changes

- 5710cf8: A `{{KEY}}` placeholder named after an `Object.prototype` key (`{{constructor}}`, `{{toString}}`, `{{hasOwnProperty}}`, `{{__proto__}}`) now counts as missing unless you pass it in `promptArgs`. Before, it was filled with the inherited value, so the agent got `function Object() { [native code] }` in its prompt and nothing complained. Now `run()` fails with "has no matching value in promptArgs", like any other missing key, and `interactive()` asks for it. Thanks to @0x2AI for the report.
- 6d416c6: Security: sandboxes in bind-mount worktree mode can no longer modify other worktrees' git admin files. Thanks to @arun02139.
- 7864a7f: `seatbelt()` now sets `CLAUDE_CODE_TMPDIR` to its private temp dir, so `claudeCode()` no longer exits on its first run with `EPERM: operation not permitted, open '/tmp/claude-<uid>'`. Claude Code ignores `TMPDIR`, and Seatbelt's profile doesn't let it write `/tmp`. A `CLAUDE_CODE_TMPDIR` set in the agent's, the provider's or `.sandcastle/.env`'s env still wins. Thanks to @andi for the report and the workaround.
- ecee3db: `seatbelt()` now finds the developer dir on a Mac where `xcode-select` was never set, so `/usr/bin/git` no longer fails at sandbox setup with `xcrun: error: unable to load libxcrun`. It takes `DEVELOPER_DIR` from the sandbox's env, then `/var/db/xcode_select_link`, then `xcode-select -p`, and makes that dir readable (an Xcode.app's whole `Contents`, which Xcode's shims need). It also sets `xcrun_db` to a file in the sandbox's private temp dir, so the shims stop printing `couldn't create cache file '…/xcrun_db-…'` on every call; a `xcrun_db` set in the env still wins. Thanks to @jflygare for the report and the diagnosis.
- bde710d: On Windows without `HOME` set (cmd and PowerShell don't set it), agent sessions are now saved to and resumed from the user's real home folder. Before, Sandcastle used a literal `~` folder relative to the current directory, so sessions landed in `~\.claude\projects\...` inside the repo. The home folder now comes from `os.homedir()`, which reads `HOME` on macOS and Linux as before, and `USERPROFILE` on Windows. Thanks to @0x2AI for the report and the fix.
- 2269011: A streamed `exec` (`onLine`) now ends a stdout line only at `\n`, dropping one `\r` before it, as JSONL does. It used Node's `readline`, which also ends a line at a lone `\r` and, from Node 24 on, at U+2028 and U+2029. JSON allows those two characters unescaped inside a string, so an agent stream frame holding one was cut in two, and the run failed with errors like `Unterminated string in JSON`. This affected `noSandbox()`, `bwrap()`, `seatbelt()`, `docker()` and `podman()`. Thanks to @maximedupre for the report.
- fc8a22e: On Windows, Sandcastle no longer deletes a live worktree when it starts from a repo path with a lowercase drive letter (`c:\repo`, which cmd.exe's `cd /d c:\repo` gives you). `git worktree list` prints the drive letter upper case, so the cleanup that runs at the start of `run()`, `createSandbox()`, `interactive()` and `createWorktree()` failed to match the live worktrees of other runs, took them for leftovers and removed them. Drive letters now compare case-insensitively, which also fixes reusing a branch's worktree from such a path. Thanks to @0x2AI for the report, the repro and the fix.
- 9ba134e: Refuse a branch whose worktree folder another branch already has, instead of silently running on that other branch. `feature/x` and `feature-x` both map to `.sandcastle/worktrees/feature-x/`; before, a run on `feature-x` reused `feature/x`'s worktree, so the agent committed to `feature/x` and `feature-x` was never created. Now that run fails with an error naming both branches. Thanks to @0x2AI for the report and the repro.

## 0.14.1

### Patch Changes

- 2146f22: `run()` and `worktree.run()`: an aborted run no longer writes to its log file after it rejects. The agent's last buffered text is flushed, and every pending log write lands, before the run settles.
- 7430f27: `sandcastle docker build-image` and `sandcastle podman build-image` now say when the project has no Dockerfile (or Containerfile), or when the `--dockerfile`/`--containerfile` path does not exist, instead of reporting a Docker failure with "Is Docker running?". Native sandboxes don't need an image.
- 7fdca8c: Fix `claudeCode()` prompts that start with a slash command (`/code-review`, a user-invoked skill) never expanding. The print command ended in `-p -`, and Claude Code passed that `-` to the model as the first token of the prompt, so the slash command was no longer at the start. The prompt is still delivered on stdin; only the trailing `-p -` is dropped (`--print` is already passed). Thanks @andrewkcorcoran!
- 662d681: Add `"max"` to the `codex()` provider's `effort` option. It maps to `model_reasoning_effort="max"`. Thanks @joe-alphafox!
- 301c56f: Security: on git 2.54 and later, which lets hooks be defined in git config (`hook.<name>.command`), a hook defined in the repository's config could run during the git commands Sandcastle runs on the host, outside the sandbox. With a bind-mount sandbox provider (`docker()`, `podman()`, or a custom `createBindMountSandboxProvider`), a sandboxed agent could plant one when the repo uses worktree config (`extensions.worktreeConfig`, which `git sparse-checkout` sets), because `config.worktree` was writable in the sandbox. This is fixed. Sandcastle's host git now disables every config-defined hook the repository defines, including ones in files it includes under any condition, while hooks from your global and system config still run; and `.git/config.worktree` and each worktree's `config.worktree` are now mounted read-only in bind-mount sandboxes (created empty if missing), so `git config --worktree` fails inside the sandbox. Isolated providers (`vercel()`, `daytona()`) were not affected.
- 6b02c8a: `sandcastle docker build-image` in a project scaffolded for podman (it has `.sandcastle/Containerfile` and no Dockerfile) now points you at `sandcastle podman build-image`, or `--dockerfile .sandcastle/Containerfile`, instead of saying native sandboxes need no image.
- 66eb8f1: `docker()` and `podman()`: an `exec` whose engine CLI is stopped by SIGTERM before the command ends now reports a non-zero exit code, instead of 0.
- 20e5579: The `.env.example` that `sandcastle init` writes for the GitHub Issues tracker now names the extra token permissions an agent needs to push branches and open pull requests (Contents and Pull requests, both read and write). It also scaffolds `GH_HOST` (and a commented `GH_ENTERPRISE_TOKEN`) for GitHub Enterprise Server. Thanks to Adam Rackis and @Rakurai for the reports.
- daab7d3: `sandcastle init` in a pnpm, yarn or bun project now says what to add to the scaffolded Dockerfile or Containerfile when it tells you to change the install hook: `RUN corepack enable` for pnpm and yarn, `RUN npm install -g bun` for bun, before the `USER` line. The image ships only npm, so the changed hook failed every run with `pnpm: not found`.
- d42f8b2: Add `memory` and `pidsLimit` options to the `docker()` and `podman()` sandbox providers.

  `memory` maps to `--memory` (with `--memory-swap` set to the same value — a hard cap with no swap headroom); `pidsLimit` maps to `--pids-limit`. Both complement the existing `cpus` option for resource-capping untrusted workloads (e.g. fork bombs, memory exhaustion). Omitted options add no flags, preserving current behavior.

- 5cd8fd3: Fix the `parallel-planner` and `parallel-planner-with-review` templates stranding finished branches. The merge phase only took branches whose implementer made commits in the current cycle, so a branch advanced in an earlier cycle but never merged dropped out for good: its implementer found the work already done, made no new commits, and the merger never saw it. The merge phase now asks git which branches are ahead of the current branch (`git rev-list --count HEAD..<branch>`). Thanks @a9a4k!
- 8c2c568: `sandcastle init` now installs the maintained `@earendil-works/pi-coding-agent` package for the Pi agent (in the scaffolded Dockerfile and the host install hint) instead of the deprecated `@mariozechner/pi-coding-agent`. Thanks @babyspectrum!
- da13b29: `noSandbox()` keeps multi-byte UTF-8 characters whole when a command's stdout or stderr splits one across two chunks. Before, each chunk was decoded on its own, so CJK text or emoji could come back as replacement characters (`�`). Thanks @KennyMcSimpson!
- 731dfcb: Fix parallel-planner templates so planner and merger no longer run `npm install` against the bind-mounted host checkout (which rewrote the host's `node_modules`).
- 06d0fc7: `pi()`: `IterationResult.usage` is now filled from pi's stream, with the token counts of the iteration's last model call, as for the other agents. Thanks @Vistyy for the report.
- f4af67d: Fix the `capDrop` JSDoc example on `podman()`: Podman's default capability set already excludes `NET_RAW` and `MKNOD`, so the example now uses `CHOWN`/`SETUID` and notes this.
- 475fc5b: Resolve the repo's real path when a run starts, so Claude Code session capture and resume work when the repo is reached through a symlink (macOS's `/tmp` → `/private/tmp`, for instance). Thanks @bfs2021.
- eb8c793: `createSandbox()` and `worktree.createSandbox()` now reject when a sandbox `onSandboxReady` hook exits non-zero, naming the command, its exit code and its stderr, and close the sandbox that just started. Before, a failed setup command (say, `npm ci`) was ignored and the sandbox came back as if setup had worked. Thanks @enwaiax!
- b6e5a31: `sandbox.run({ logging: { type: "stdout" } })` on a `createSandbox()` sandbox now shows the agent's text, tool calls and run status in the terminal, as `run()` does. Before, it printed nothing unless `verbose` was on. Thanks @zero-two-rafaeltab!
- 0612e9a: The `parallel-planner-with-review` template now runs the reviewer whenever an issue's branch is ahead of the current branch, not only when this cycle's implementer made commits. Before, a branch whose review failed in an earlier cycle got no new commits when its issue came round again, so it skipped review and went straight to the merger. Thanks @pawridisepetmanagement for the approach (#938)!
- 3943e95: Stopping a `seatbelt()` run with Ctrl-C (SIGINT) or SIGTERM now removes its private home and temp dir (`$TMPDIR/sandcastle-seatbelt-*`), as `bwrap()` already does. Before, every interrupted run left one behind, holding the agent's private home.
- 676c8c5: Report signal-terminated commands as failures in the Docker and Podman sandbox providers, so interrupted agents are no longer mistaken for successful runs. A command killed by a signal now returns `exitCode: 1` instead of `0`. Thanks @cookerpapa!
- 2a00a32: `claudeCode()`: `Skill` tool calls now show in the run log and as `toolCall` events, with the skill's name as the argument. Thanks @marcoscale98 for the report.
- 2df5c63: Fix `close()` on a `sprites()` sandbox rejecting with `sprite not found` when the Sprite is already gone (deleted out-of-band, expired or reaped), which left the worktree on disk. A Sprite that no longer exists now counts as closed, so the worktree is removed as usual. Any other error from deleting the Sprite still rejects `close()`.
- bfd2211: `sprites()`: when an `exec` connection fails, the error now names the failed connection and leaves out the exec URL's query string, which holds the command's env values.
- ed8e716: Declare `@standard-schema/spec` as a dependency. The public types (`Output.object`'s `schema`) import `StandardSchemaV1` from it, so without it installed TypeScript could not resolve those types. Thanks @Vistyy for the report.
- 7a8cf5c: Structured output now works when an agent splits its tagged reply across several assistant messages. Claude Code can continue a long reply in a new message and then repeat only the last message as its final result, so `run()` saw the closing tag without the opening one and threw "Structured output tag <result> not found". `run()` now reads the whole streamed reply in order, and `stdout` holds it once, without the repeated last message. This also applies when a hanging agent is completed by the completion timeout. Thanks @cookerpapa!
- 72b2011: `vercel()`: a streamed `exec` now delivers a last output line that has no trailing newline to `onLine` (`printf 'a\nb'` gives `["a", "b"]`, not `["a"]`).
- 927f43b: `vercel()` now creates non-persistent sandboxes, so stopping one no longer leaves a snapshot behind that counts against your Vercel snapshot storage. Pass `persistent: true` to keep Vercel's default.
- e61d4fb: Fix `sandcastle init` never creating the `Sandcastle` GitHub label on Windows. The `gh label create` command ended in a Unix-only `2>/dev/null`, which `cmd.exe` rejects, and the failure was silently ignored. The redirect was redundant, since the command already runs with `stdio: "ignore"`, so it is removed. Thanks @AntonioGassner!

## 0.14.0

### Minor Changes

- d99fff8: Add an E2B isolated sandbox provider, `e2b()` from `@ai-hero/sandcastle/sandboxes/e2b`. It needs the optional `e2b` peer dependency and `E2B_API_KEY` (or the `apiKey` option). Use a template that ships your agent's CLI, such as `e2b({ template: "claude" })`.
- 8783573: Add `modal()`, an isolated sandbox provider for [Modal](https://modal.com) sandboxes, at `@ai-hero/sandcastle/sandboxes/modal`. Install `modal` (an optional peer dependency) and set `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET`, or pass `tokenId` and `tokenSecret`. By default it builds a `node:24-bookworm` image with Claude Code installed; pass `image` for your own. Sandboxes live for an hour unless `timeoutMs` says otherwise, and `sandboxId` is the Modal sandbox id.
- 775a8df: Add `sprites()`, a Fly.io Sprites isolated sandbox provider, at `@ai-hero/sandcastle/sandboxes/sprites`. It needs `@fly/sprites` (an optional peer dependency, which asks for Node 24 or later) and a token in `SPRITES_TOKEN` (or `SPRITE_TOKEN`, or the `token` option). Each sandbox is a new Sprite with the repo at `/home/sprite/workspace`; `sandboxId` is the Sprite's name. Sprites persist until deleted, so Sandcastle deletes the Sprite on `close()`, when setup fails, and from a background process when the run is interrupted or exits without closing it.

### Patch Changes

- 73ce215: docker() and podman(): the worktree admin directories can no longer be renamed from inside the sandbox.
- 14507d6: Add a Glossary page to the user docs (`docs/guide/glossary.md`, in the Reference group) that defines every term in one place. Guide pages no longer open with definition blocks; instead, each page links the first mention of a term to its glossary entry.

## 0.13.0

### Minor Changes

- 0210ba0: Add session resume to the `copilot()` agent. Sandcastle now captures each Copilot session's `events.jsonl` to `~/.copilot/session-state/<id>/` on the host, and `r.resume()` (or `resumeSession`) copies it back into the sandbox and runs `copilot --resume=<id>`. Opt out with `copilot(model, { captureSessions: false })`. The Copilot CLI has no fork, so `r.fork()` throws a `ForkNotSupportedError` naming `copilot` before any sandbox starts.
- cd39292: Add session resume to the `cursor()` agent. Sandcastle now captures each Cursor chat's `store.db` to `~/.cursor/chats/<md5-of-cwd>/<chat-id>/` on the host, byte for byte, and `r.resume()` (or `resumeSession`) copies it back into the sandbox and runs `agent --resume=<id>`. Opt out with `cursor(model, { captureSessions: false })`. The Cursor CLI has no fork, so `r.fork()` throws a `ForkNotSupportedError` naming `cursor` before any sandbox starts.
- 734adb6: Fix the `Context window: NNNk` line so it shows the last model call's input tokens (cache included) for every agent, never a running total. claudeCode now reads it from the stream, so it also shows on noSandbox, vercel and with `captureSessions: false`. codex reads it from its captured session instead of the cumulative `turn.completed` total, and shows the model's limit (`34k / 258k`). pi, opencode and copilot now show it. cursor shows none, because it reports only a whole-turn total. When an iteration fails, the line still shows for the iterations that finished. New `IterationResult.contextWindow` (`{ tokens, limit? }`).
- 2472e66: `sandcastle init` with `--sandbox bwrap` or `--sandbox seatbelt` now checks the host: it warns, with the exact install command, when the sandbox tool or the chosen agent's CLI is missing, and still writes the files. With the beads issue tracker it scaffolds an identity mount of `.beads/` (at its host path, with `BEADS_DIR` set to match) and skips the bd version warning, since the host's own `bd` is used. With GitHub Issues, the next steps say to put `GH_TOKEN` in `.sandcastle/.env`.
- 5d4d06b: `sandcastle init` offers the native sandbox providers. The interactive prompt lists the host OS's native provider first and preselects it, marked "(recommended)": `bwrap` on Linux (and WSL2), `seatbelt` on macOS, then Docker and Podman. `--sandbox bwrap|seatbelt|docker|podman` is accepted on any OS. A native provider scaffolds no Dockerfile or Containerfile and has no build-image prompt, `--build-image` flag or build-image next step; the main file imports the chosen provider. Non-interactive `init` still requires `--sandbox`, and `init --sandbox docker` is unchanged.
- de65fb3: Add `bwrap()`, a native sandbox provider for Linux and WSL2, at `@ai-hero/sandcastle/sandboxes/bwrap`. It runs each command in Bubblewrap, with no image and no daemon: the host's system dirs read-only, the worktree at its host path, a private home at `/home/agent` and a private `/tmp` (both removed on close), its own PID namespace (every process the command started dies with it, even when your Node process is hard-killed: SIGKILL, the OOM killer), the host network, and only the env vars Sandcastle passes in. `exec` with `sudo: true` rejects, and `interactive()` with a native provider throws `NativeInteractiveNotSupportedError`.

  Constructing `bwrap()` checks once per process that Bubblewrap is usable, and throws a new `NativeSandboxUnavailableError` (exported from `@ai-hero/sandcastle`, with `message` and an optional `fixCommand`) if it isn't: on a non-Linux OS (use `seatbelt()` on macOS), when `bwrap` isn't on `PATH` (the fix is your distro's install command), or when the kernel blocks unprivileged user namespaces (Ubuntu 24.04+ AppArmor; the fix is an AppArmor profile for `bwrap`). It throws before any worktree exists and never falls back to running unsandboxed.

  `bwrap()` runs your host's agent CLI with no image: every directory on the host `PATH` is readable inside the sandbox, plus the install root of each executable symlinked from one (an nvm-installed `codex`, a `claude` in `~/.local/bin`), and the child's `PATH` is the host `PATH` filtered to what it can see. The install root is the executable's package when it sits under a `node_modules` dir, and otherwise only the executable's own directory, so an `npm link`ed checkout or a stray `package.json` above your projects doesn't expose them. A `PATH` entry equal to your home directory or an ancestor of it, and an install root holding a `.git`, are never mounted. `seatbelt()` resolves its toolchain by the same rules. Add other paths with the `mounts` option: each appears at its own host path, so `sandboxPath` must equal `hostPath` (`bwrap()` throws otherwise), and `readonly` defaults to `false`.

- 6a12a94: Add `seatbelt()`, a native sandbox provider for macOS 14 or later, at `@ai-hero/sandcastle/sandboxes/seatbelt`. It runs each command under the system `/usr/bin/sandbox-exec` with a deny-by-default Seatbelt profile, with no image and no daemon: the host's system toolchain and `PATH` dirs read-only, the worktree and git dirs read/write at their host paths, a private home and temp dir (both removed on close), the host network, and only the env vars Sandcastle passes in plus `PATH`, `HOME` and `TMPDIR`. The git control files stay read-only and the dirs holding them can't be renamed aside. The agent can't signal your processes, though Seatbelt can't fully hide them. Each `exec` leads its own process group, which is killed when it exits, on close, on shutdown and, through a small host watchdog, when your Node process is hard-killed (SIGKILL, the OOM killer). A known limit: a process that leaves its group with `setsid` or `setpgid` survives all of these, still under the Seatbelt profile. Copies to and from `/home/agent` land in the private home. Session capture and resume work for every agent, including opencode session export and Claude Code subagent transcripts. Add other paths with `mounts` (each at its own host path, as for `bwrap()`). `exec` with `sudo: true` rejects, and `interactive()` throws `NativeInteractiveNotSupportedError`.

  Constructing `seatbelt()` checks once per process that Seatbelt works, and throws `NativeSandboxUnavailableError` if it doesn't: on a non-macOS OS (use `bwrap()` on Linux or WSL2), on macOS older than 14, or when `sandbox-exec` is missing or fails (for instance inside another Seatbelt sandbox). There is no install command on macOS, so the error has no `fixCommand` and points to `docker()`. It never falls back to running unsandboxed.

- 57faed6: Add session resume and fork to the `opencode()` agent. OpenCode keeps sessions in its SQLite database, so after each run Sandcastle runs `opencode export <id>` in the sandbox and stores the JSON under `~/.local/share/opencode/sandcastle-sessions/<id>.json` on the host. `r.resume()` (or `resumeSession`) copies it back, runs `opencode import`, and continues with `opencode run --session <id>`; `r.fork()` adds `--fork`, so the fork gets a new session id and the parent is left alone. Opt out with `opencode(model, { captureSessions: false })`.
- e9b1ce1: A `BindMountSandboxHandle` can now report `sandboxHomedir` and `sandboxTmpdir`: the agent's home and a writable temp dir, as commands inside the sandbox see them. Session capture and resume build every path they use inside the sandbox from these (the Claude Code projects dir and its subagent transcripts, the Codex, pi, Cursor and Copilot session dirs, and the opencode export file) instead of a fixed `/home/agent` and `/tmp`. Both are optional and default to `/home/agent` and `/tmp`, so `docker()`, `podman()` and custom providers behave as before, and an explicit `sessionStorage` sandbox dir still wins.

### Patch Changes

- 94c8953: `sandcastle init --issue-tracker beads` now checks the host's `bd version` against the image's pinned bd 1.3.2 and warns on a mismatch. Every beads sandbox opens the host's `.beads/` with the image's bd, which migrates the database; an older host bd then fails to create issues (`fk_events_issue`). The warning names both versions and says which one to change.
- b6cb2bb: Fix the beads issue tracker in worktree sandboxes. `sandcastle init --issue-tracker beads` now scaffolds a `sandboxOptions` that every sandbox call receives: a mount of the host's `.beads/` and `BEADS_DIR` pointing at it, so merge-to-head and branch sandboxes share the host's beads database instead of failing with "no beads database found". The beads image now installs a pinned, checksum-verified bd release (`ARG BEADS_VERSION`, default 1.3.2) instead of the unpinned main-branch install script.
- 912b7ef: `bwrap()` now removes each sandbox's private home and `/tmp` when a run is interrupted. Before, SIGINT or SIGTERM (a Ctrl-C) killed the sandbox's processes but left a `sandcastle-bwrap-*` dir in the host's temp dir, holding the agent's home (`.claude/`, `.claude.json`, `.gitconfig`), one more after every interrupt. The same removal runs when the process exits without closing the sandbox.
- 00cfde0: Add a `capDrop` option to `docker()` and `podman()`. Each listed Linux capability (named without the `CAP_` prefix, or `"ALL"`) is passed to `docker run`/`podman run` as its own `--cap-drop` flag, so a sandbox can run without capabilities such as `NET_RAW`. The names are typed as `LinuxCapability`, so a misspelt one fails at compile time.
- a9a04cc: Fix Claude Code session capture for repo paths containing `.` or other non-alphanumeric characters. `encodeProjectPath` now names the `~/.claude/projects/` directory exactly as Claude Code does: every character that isn't an ASCII letter or digit becomes `-` (including `.`, `_`, spaces and a Windows drive colon), and names over 200 characters are truncated with Claude Code's hash suffix. Previously only path separators were replaced, so a captured session for a repo like `~/repos/my.app` landed in a directory `claude --resume` never looks in, and native sandboxes failed session capture for every worktree under `.sandcastle/worktrees`.
- 516a8d0: Fix `copyToWorktree` so each path lands at the same relative path in the worktree: a directory that already exists there (e.g. one holding tracked files) is merged into instead of nested (`cfg/cfg`), and missing parent directories of a nested path (e.g. `deep/a/b/c.txt` under an ignored `deep/`) are created instead of failing the run.
- 26ec236: `createSandbox()` and `worktree.createSandbox()` now pass the agent provider's `env` (e.g. `claudeCode(model, { env })`) to the agent on each `sandbox.run()`. It was silently dropped, because the container starts before an agent is chosen. The env is exported for that run's agent process only, and keys that overlap the sandbox provider's `env` are rejected, as in `run()`.
- 21e4c55: Fix `{{TARGET_BRANCH}}` under `createWorktree()`: `wt.run()` and `wt.interactive()` now set it to the host's current branch, as `run()` and `interactive()` do, instead of the worktree's own branch.
- 43a38c8: Show cursor's tool calls in the run log again. Current Cursor CLIs report shell commands as `shellToolCall` and file writes as `editToolCall`, which the parser didn't know, so a cursor run showed prose only. They now display as `Bash(<command>)` and `Edit(<path>)`.
- bf39c6f: Restructure the user docs in `docs/guide/` around the glossary: one page per major term (core concepts, sandbox providers, branch strategies, agent providers, agent sessions, iterations, structured output, prompts, hooks, init, run logs), each opening with the term's definition, plus a Reference group for `run()` and the CLI. The glossary is now `GLOSSARY.md` (was `CONTEXT.md`).
- 5ec951f: Move the user docs out of `README.md` into one page per topic under `docs/guide/`, ordered by `docs/guide/toc.json`. The README keeps the overview and links to every page; the same pages are published at aihero.dev/sandcastle.
- 5999abe: Fix the Codex `.env.example` template written by `sandcastle init`: it now uses `CODEX_API_KEY` (the only API-key variable `codex exec` reads from the environment) instead of `OPENAI_KEY`, which nothing read.
- 8adb685: Make `daytona()` work on Daytona's default snapshot. The repo now syncs into `<workdir>/workspace`, which the `daytona` user can create, instead of replacing the home directory. The resolved env (`.sandcastle/.env` keys, `daytona({ env })`, the agent's env) now reaches the sandbox as `envVars`, with explicit `create.envVars` taking precedence. The `@daytona/sdk` peer range is widened to `>=0.164.0 <1.0.0`.
- 50c51b9: Fix a streamed `exec` on `daytona()` hanging forever when the command runs `exit N`. Daytona runs session commands in one long-lived shell, and a top-level `exit` ended that shell, so no exit code was ever recorded. The provider now runs each streamed command in a subshell, so it returns with exit code `N`. Should the session shell die some other way, the call now fails with an error within about 15 seconds instead of hanging.
- cc07b94: Fix `daytona()` dropping `stdin`, so `claudeCode` got the prompt `-` and made no commits. The provider now writes stdin to a file in the sandbox and redirects it into the command. A failed non-streamed command on Daytona also now reports its output as `stderr`, so the error says why it failed and not just its exit code.
- 2947f70: Shell expressions (`` !`command` ``) inside HTML comments in a prompt file no longer run. Before, the blank template's scaffolded `prompt.md` ran its own commented-out examples, so it failed as shipped (for example `gh issue list … exited with code 4`).
- c70820f: Fix README Quick start: correct the mislabelled `// 3.` comment to `// 4.` under step 4, and reword step 3 to copy `.sandcastle/.env.example` to `.sandcastle/.env` before filling in values, matching the command order.
- d4f20bb: Fix `copyToWorktree` on isolated sandboxes (Vercel, Daytona): paths are now read from your repo instead of the fresh worktree, so gitignored files like `.env` and `node_modules` actually reach the sandbox. Before, they were silently skipped.
- 2226242: Close sandboxes whose provider `create()` finishes after the container start timeout (or after the run is interrupted), so a slow Daytona, Vercel, Docker or Podman create no longer leaves a sandbox running with no handle.
- 45005dd: Close isolated (remote) sandboxes such as Daytona and Vercel when setup fails after `create()`. A failed or timed-out sync-in or `copyToWorktree` copy-in no longer leaves the sandbox running.
- 074cc43: Fail the run when the agent reports an error in its own stream, even if it exits 0. pi (an `agent_end` whose last message has `stopReason: "error"`) and opencode (an `error` event) both exit 0 after an API error, so `run()` used to log "Run complete" with no commit. Claude Code and Cursor `result` lines with `is_error: true`, Codex `turn.failed`, and Copilot `error` events are surfaced the same way. Custom agent providers can emit the new `error` `ParsedStreamEvent`.
- a4fe634: Fix verbose file logging: each raw JSON stream line now starts on its own line. Previously a raw line could be written onto the end of a line of agent text that had no trailing newline.
- 3633232: Fix `vercel()` leaking a sandbox when its setup fails inside the provider's `create()`, such as creating the worktree folder. The sandbox now stops before the error is thrown, instead of running until Vercel's timeout.
- 74d0da5: Make `vercel()` work on Vercel's default image. Setup failed on every call with no `runtime`, because the default image has no `/vercel/sandbox` folder and the provider created the worktree folder without its parents. It now creates it with `mkdir -p`. The `runtime` docs now say the default image ships the `claude` CLI, and the named runtimes (`node24`, `node22`) ship none.
- d90297e: `vercel()` now reads `VERCEL_TOKEN`, `VERCEL_TEAM_ID` and `VERCEL_PROJECT_ID` from the environment when the matching options aren't passed. Before, a token in the environment was ignored and `vercel()` failed with "Could not get credentials from OIDC context". A token without a team or project id now fails naming the missing variable.
- d6263d2: Fix `vercel()` dropping `stdin`, so `claudeCode` (and pi, and codex resume) got the prompt `-` and the run "succeeded" with no commits. The provider now writes stdin to a file in the sandbox and redirects it into the command, as `daytona()` does.
- 05c12ce: Fix `noSandbox()` on Windows mangling agent commands (#940). cmd.exe doesn't understand the POSIX quoting in Sandcastle's commands, so `--model 'claude-fable-5'` reached the agent CLI with the quotes attached, and prompts containing `&`, `|` or `%` were cut short or interpreted. On Windows, `noSandbox()` now splits a simple command into its arguments and starts the program directly; `.cmd` npm shims are run through cmd.exe with correct escaping. An argument a `.cmd` shim can't receive (a newline, or a command line over cmd.exe's 8191-character limit) now fails with a clear error instead of being silently cut short. Commands that use shell syntax still run through cmd.exe as before.
- d2e0360: Copy `createWorktree({ copyToWorktree })` files into isolated sandboxes (Daytona, Vercel) started by `wt.run()`, `wt.interactive()` and `wt.createSandbox()`. They were copied into the host worktree only, and the git-bundle sync-in dropped them because they are usually gitignored.
- e9bd882: Security: with a bind-mount sandbox provider (`docker()`, `podman()`, or a custom `createBindMountSandboxProvider`), a sandboxed agent could make the git commands Sandcastle runs on the host execute code, outside the sandbox, through files it could write in the repo's `.git`. This is fixed. Sandcastle now mounts `.git/config`, `.git/hooks`, `.git/info`, the worktree's `.git` file and its `commondir` read-only in the sandbox, and every git command it runs on the host checks where the repo's `.git` leads and ignores repository hooks and program-running repository config (your global and system git config still applies). As a result, `git config` without `--global` now fails inside the sandbox, and host-side merges no longer run the repository's hooks. Isolated providers (`vercel()`, `daytona()`) were not affected. Thanks to the reporter of #1010.
- 79664a7: Security: with an isolated sandbox provider (`vercel()`, `daytona()`, or a custom `createIsolatedSandboxProvider`), a sandboxed agent could make sync-out write files outside the host worktree, because the host trusted the file paths the sandbox reported. This is fixed. Sync-out now refuses an absolute path, a `..` segment, a path inside `.git`, a symlink on the host that leads outside the worktree, and a patch that would create a symlink pointing outside it, and fails with the new `SyncOutPathError` rather than skipping the file. Separately, for every provider, the `git fetch origin` Sandcastle runs when it reuses a worktree (and every other git command it runs on the host) could be made to run a program the repo chose, through a remote helper URL or a program planted on a `PATH` entry inside the repo or relative to it. Host git now ignores those `PATH` entries, runs `git` by absolute path, and only allows the `file`, `git`, `http`, `https` and `ssh` transports unless you set `GIT_ALLOW_PROTOCOL` yourself. Bind-mount providers (`docker()`, `podman()`) were not affected by the sync-out issue.
- 5c472c8: Host-side git calls no longer resolve each `PATH` entry one after another before running. The check now resolves them concurrently. On WSL, where `PATH` carries dozens of slow `/mnt/c` entries, this saves about 100ms per git call, which adds up to seconds across a run's sync steps.
- 4ee20c4: Stop a host hook's whole process tree when it times out or is aborted. Before, `run()` rejected with "Host hook '…' timed out" but the hook (and anything it started, such as `sleep` in `sleep 15; echo late > f`) kept running and wrote its side effects after the run was over. A `copyToWorktree` copy that times out now kills its `cp` too.
- d9b6573: Validate timeout options up front: `idleTimeoutSeconds`, `completionTimeoutSeconds` and every `timeouts.*Ms` key now reject zero, negative or `NaN` values with an error naming the option, before any worktree or sandbox is created. Error messages no longer point to CLI flags that don't exist: the idle-timeout error names the `idleTimeoutSeconds` option (not `--idle-timeout`), and passing both prompt sources says `prompt` and `promptFile` (not `--prompt`/`--prompt-file`).
- e0b21ca: `sandcastle init`'s next steps now reflect what init did: the run step uses the detected package manager (`pnpm run sandcastle`, `yarn run sandcastle`, `bun run sandcastle`), the zod step is skipped once zod is installed or already declared, and the `onSandboxReady` note names the detected install command.
- d372b85: Without a TTY, `sandcastle init` now checks every flag it would prompt for (including `--build-image` and `--install-template-deps`) before writing anything, and names all the missing flags in one error. Before, a missing `--build-image` failed only after `.sandcastle/` had been written, leaving a partial scaffold that blocked a rerun.
- 714d033: `sandcastle init` now scaffolds a project consistent with the options it was given. `--image-name` is written into the scaffolded main file (`docker({ imageName })` / `podman({ imageName })`), so the first run uses the image init built rather than the default-named one; the "build later" hint and the custom tracker's setup doc include it too. The opencode and copilot Dockerfiles no longer carry a literal `${SANDBOX_REPO_DIR}` in their comments. `init --agent copilot` declares `COPILOT_GITHUB_TOKEN` instead of `GITHUB_TOKEN`, which the github-issues tracker's `GH_TOKEN` would otherwise shadow.
- df7dd0d: Fix merge-to-head runs naming two different temp branches. `run()` and `interactive()` now create the worktree on the same temp branch they show in the "Started on branch" banner, the log filename, the run summary and `{{SOURCE_BRANCH}}`, instead of generating a second name.
- 185c33f: merge-to-head no longer leaves the host in a bad state when something fails. A failed `run()` deletes its temp branch unless the agent left commits on it (then it's kept, with a message on how to merge or discard it). A failed merge back is aborted, so the host branch is unchanged and the suggested `git merge <temp>` retry works, and the error now includes what git said. A merge-to-head `createWorktree()` deletes its temp branch on `close()` once its commits are on another branch.
- 0e508a3: The exported `OutputDefinition` type is now `OutputObjectDefinition<unknown> | OutputStringDefinition` instead of using `any`. Every `Output.object(...)` value is still assignable to it. Code that reads `.schema` off a plain `OutputDefinition` now gets `unknown` output instead of `any`.
- b7ab23f: Document that `pi()` without `thinking` uses pi's own default (`medium`), which some models reject (e.g. `anthropic/claude-haiku-5-5` with pi 0.73.1), and that `{ thinking: "off" }` fixes it.
- 996dc0a: Fix `r.fork()` with the `pi()` agent: it now passes `--fork <id>` instead of `--session <id>`, so the fork runs under a new session id and leaves the parent's session file untouched. Before, the fork resumed the parent in place, returned the parent's id, and appended to its JSONL.
- 4b22950: Show pi's tool calls in the run log again. Pi names its built-in tools in lowercase (`bash`), which the parser's case-sensitive allowlist dropped, so no `Bash(...)` line appeared and the prose either side of a tool call ran together.
- 38d4258: Fix `IterationResult.sessionFilePath` for pi: it is now the captured session JSONL on the host, as documented, instead of the sessions directory that holds it.
- 4406dbc: `podman()` now removes its container straight away on teardown (`podman rm -f --time 0`). Before, an interrupted run (SIGINT/SIGTERM) could leave the container stuck in `Stopping`, and every normal teardown waited out podman's 10-second stop timeout.
- f45a1e6: The README leads with the native sandboxes, `bwrap()` and `seatbelt()`, in Prerequisites, Quick start and Sandbox Providers, with Docker and Podman second. A new Containment section says what a native sandbox protects against and what it doesn't (kernel escapes, host localhost, process listing and detached processes on macOS), and new notes cover Windows through WSL2, the Ubuntu 24.04+ user-namespace fix, logging in through env, `sudo: true` hooks, `interactive()`, and agents' own sandboxes.
- 462f97b: `RunResult.resume()` and `.fork()` no longer inherit `output` from a structured-output run. Before, the follow-up re-ran the tag check against its new prompt and rejected with `output tag <…> not found in the resolved prompt` unless the prompt repeated the tag. Pass `output` to the follow-up to get structured output from it.
- de312b3: Fix `resume()` and `fork()` rejecting with "promptArgs is only supported with promptFile" after a `promptFile` + `promptArgs` run. The follow-up prompt is inline, so it no longer inherits the original run's `promptArgs`. This covers `run()` and `sandbox.run()` (including a worktree's sandbox).
- cbc2612: `run()` no longer keeps the host process alive after an abort or timeout: agent output that arrives after the agent invocation has settled no longer restarts the idle-timeout and "Agent idle for N minutes" timers.
- 6e20df1: `run()` now keeps its worktree when interrupted, as the `signal` docs say. Aborting via `signal` no longer removes a clean worktree; it prints where the worktree is kept. On SIGINT/SIGTERM, `run()` now prints the kept worktree's path and cleanup command, as `createSandbox()` already did, instead of leaving it behind silently.
- 3afc1fc: `sudo: true` sandbox hooks now run the whole command as root. On `docker` and `podman` they run as the container's root user (`exec --user 0:0`), so they work on the image `sandcastle init` scaffolds, which has no `sudo`. On `daytona` the command is wrapped in `sudo sh -c`, so a compound command (`a && b`) is elevated as a whole, not just its first part. `sandcastle docker remove-image` and `sandcastle podman remove-image` on a missing image now say the image does not exist, instead of asking whether the engine is running.
- 044d842: The `Sandbox` handle from `createSandbox()` and `worktree.createSandbox()` now exposes `sandboxId`, the provider's id for the sandbox, so a process that supervises sandboxes from outside (a run registry, a kill step for stuck runs) can inspect or remove it with the provider's own tools. `docker()` and `podman()` set it to the container name (`docker rm -f <sandboxId>`), `vercel()` and `daytona()` to the vendor's sandbox id. It is `undefined` for `noSandbox()`, `bwrap()` and `seatbelt()`, which have nothing outside the process to address. Custom providers can set `sandboxId` on their bind-mount or isolated handle.
- b5aaa29: Stdout logging no longer breaks streamed agent text mid-word across lines. `ClackDisplay` now buffers text chunks into whole lines and flushes any partial line before the next tool call or status line, and at the end of the run.
- e9bd882: Fix a temp-dir leak on Windows: the `sandcastle-git-*` directory holding a worktree's corrected `.git` file is now removed when the sandbox closes, or fails to start.

## 0.12.0

### Minor Changes

- 1e15922: Bump default Claude Code model from `claude-opus-4-7` to `claude-opus-4-8`. The new default applies to the `DEFAULT_MODEL` constant, the `claude-code` agent entry surfaced by `sandcastle init`, and the scaffolded templates (`blank`, `parallel-planner`, `parallel-planner-with-review`). Passing an explicit model to `claudeCode(...)` is unaffected.
- 0f577a4: Add `sandbox.exec(command, options?)` to the `Sandbox` handle returned by `createSandbox()` (and by `worktree.createSandbox()`). The method delegates to the provider handle's `exec()` and returns the full `ExecResult` — non-zero `exitCode` is surfaced, not thrown — so harnesses can run shell commands (tests, lints, custom verification gates) directly in the same warm sandbox between `run()` calls without reaching for the underlying provider handle. `cwd` defaults to the sandbox repo path so behavior is consistent across providers; pass `cwd` to override.

### Patch Changes

- c505d49: Fix file-mode logging so streamed agent text flows as contiguous prose instead of one chunk per line. Added a dedicated `textChunk` streaming method to the display service (raw, no implied newline in file mode) and pointed the text-delta buffer at it, leaving the line-oriented `text()` for discrete entries like context-window summaries. Structured entries (tool calls, status, summaries) still always begin on their own line, even when they immediately follow a mid-line streamed chunk.

## 0.11.0

### Minor Changes

- 9f3f6d5: Add `maxRetries` to `Output.object` and `Output.string` for built-in retry of structured-output runs. When extraction or validation fails, `run()` resumes the failed agent session and feeds back a token-efficient description of the error so the agent can re-emit a corrected tag, up to `maxRetries` extra attempts (default: `0`). Retries require an agent provider that supports session resumption (`claudeCode`, `codex`, `pi`); calling `run()` with `maxRetries > 0` against a non-resumable provider (`cursor`, `opencode`, `copilot`) fails at entry with a clear error.
- bce86dd: Add `resumeSession` to `sandbox.run()` and expose `.resume(prompt, options?)` / `.fork(prompt, options?)` on `SandboxRunResult`. The new options mirror `RunOptions.resumeSession` and `RunResult.resume()/fork()`, but continue the agent session _inside an existing long-lived `createSandbox()` container_ — so the container, worktree, and on-ready dependencies stay warm across implement → review → edit phases instead of each phase paying container boot. Resume is gated on the session-capture fix in this release; non-bind-mount providers skip capture and therefore have nothing to resume from.

### Patch Changes

- bce86dd: Fix `createSandbox().run()` and `createWorktree().run()` not capturing the agent session on bind-mount providers — `iterations[].usage` stayed `undefined`, and the resulting `"Context window: NNNk"` line never printed. The `reuseFactoryLayer` that both entry points install was dropping `bindMountHandle` from the `SandboxInfo` it passed to the orchestrator, so the session-capture gate (`provider.captureSessions && provider.sessionStorage && sessionId && bindMountHandle`) silently no-op'd. The handle is now plumbed through, gated on `sandbox.tag === "bind-mount"` so isolated and no-sandbox providers still bypass capture cleanly.
- f7879c5: Fix `createWorktree({ branchStrategy: { type: "merge-to-head" } })` not merging the agent's commits back to the host's current branch. `wt.run()`, `wt.interactive()`, and `wt.createSandbox()` previously forwarded the worktree's temp branch as an explicit branch, which routed `SandboxLifecycle` through its "explicit branch" path and skipped the merge step entirely — commits landed on the temp branch but never on HEAD. They now pass `branch: undefined` (so the lifecycle records the host's current branch and merges back to it) while keeping the worktree's source branch alive for subsequent calls.
- 0e1df92: Fix Cursor Dockerfile failing on macOS hosts where the user's GID is `20` (already used by the `dialout` group in `node:22-bookworm`). `groupmod`/`usermod` in the Cursor template now use `-o` (`--non-unique`), matching the other agent templates.
- 702d829: Fix `noSandbox()` failing with `spawn sh ENOENT` in PowerShell / `cmd.exe` on Windows. The provider now routes `exec` commands through `cmd.exe /d /s /c` on Windows and spawns interactive agents with `shell: true` so npm `.cmd`/`.ps1` wrappers (e.g. `claude.cmd`) resolve via `PATHEXT`. POSIX hosts are unchanged.
- 9a895ba: Fix Docker bind-mount sandbox failing on Windows hosts with `too many colons` when launched via `interactive()` (non-head strategy), `worktree.interactive()`, or `worktree.run()`. These three entry points called `resolveGitMounts` but skipped the `patchGitMountsForWindows` step, so the parent `.git` mount kept its `C:\...` sandbox path and Docker rejected the resulting volume string. They now mirror the existing wiring in `SandboxFactory` and `createSandbox`.
- 595e21e: Improve the `WorktreeManager` error raised when the requested branch is already checked out in the host's main working tree (or any other unmanaged worktree). The message now explains why this happens — sandcastle's branch and merge-to-head strategies run the agent in a git worktree under `.sandcastle/worktrees/`, and git refuses to check out the same branch in two worktrees at once — and tells the caller to pick a different branch or switch the main working tree first. No behaviour change: sandcastle still does not attempt smart recovery here.

## 0.10.0

### Minor Changes

- e445b70: Add `verbose` option to the `logging` configuration on `run()`, `createSandbox().run()`, and `createWorktree().run()`.

  When set to `true`:
  - In file mode (`{ type: "file", path, verbose: true }`), every raw stdout line the agent emits is appended verbatim to the same log file at `path` in real time, interleaved with the human-readable log output.
  - In stdout/terminal mode (`{ type: "stdout", verbose: true }`), raw lines are written to `process.stdout`.

  Includes lines the provider's stream parser would otherwise drop (e.g. tool-use blocks for unrecognised tools) — exactly what's needed to debug a stuck or unexpectedly silent agent.

  A new `{ type: "raw"; line; iteration; timestamp }` variant is also surfaced through `onAgentStreamEvent`, so callers forwarding to external observability systems get every raw line too.

## 0.9.0

### Minor Changes

- 47184de: Capture Claude Code subagent / workflow session transcripts to the host alongside the main session. Previously only the main `<sessionId>.jsonl` was copied off the sandbox; transcripts written by the `Agent` tool and the `Workflow` tool under `<sessionId>/subagents/agent-*.jsonl` were lost on teardown. They are now captured with the same sandbox→host `cwd` rewrite. Failure to capture an individual subagent transcript is best-effort and logs a warning; the main session capture remains fatal on failure.

### Patch Changes

- 86aec83: `sandcastle init` now scaffolds `CLAUDE_CODE_OAUTH_TOKEN=` (with a commented `ANTHROPIC_API_KEY=` fallback) for the Claude Code agent, and the next-steps copy points users at `claude setup-token` instead of the closed issue #191.
- 03dcc25: Guard `substitutePromptArgs` against `undefined`/`null` values in `promptArgs`. Previously, a present-but-nullish value (e.g. `{ TITLE: undefined }` from an orchestrator's `JSON.parse` output) bypassed the existence check and crashed with an unguarded `TypeError` on `.toString()`. Now surfaces a clean `PromptError` naming the offending key. `findMissingPromptArgKeys` also treats present-but-nullish values as missing, so the interactive prompt-fill flow asks the user to supply the value rather than failing through.

## 0.8.0

### Minor Changes

- cf92a17: Add `permissionMode` to `claudeCode()` and `approvalsReviewer` to `codex()` — provider-level options for AI-mediated per-tool approval, an alternative to full bypass for AFK host runs (`noSandbox()` + `run()`).

  `claudeCode({ permissionMode: "auto" })` emits `--permission-mode auto` instead of `--dangerously-skip-permissions`. Accepts any of Claude's permission modes: `default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`.

  `codex({ approvalsReviewer: "auto_review" })` swaps `--dangerously-bypass-approvals-and-sandbox` for `-a on-request -s danger-full-access -c approvals_reviewer="auto_review"` so Codex's reviewer agent evaluates each approval prompt.

### Patch Changes

- 932302b: Bump the Codex default model from `gpt-5.4-mini` to `gpt-5.4` in `sandcastle init` scaffolding and the interactive agent picker. The previous default was underpowered for implementation work.
- c6c3026: Fix `opencode()` interactive sessions (and the `init` scaffold's opencode `setupCommand`) seeding the prompt with `-p`, which is the `opencode run`/`attach` basic-auth password flag, not a prompt seed. Use `--prompt` (the TUI's long-form-only seed flag) instead. The TUI pre-fills the textbox but does not auto-submit (see [sst/opencode#3937](https://github.com/sst/opencode/issues/3937)).

## 0.7.0

### Minor Changes

- 22113ca: `sandcastle init` now supports fully non-interactive setup. Every interactive prompt has a paired CLI flag (`--issue-tracker`, `--create-label`, `--build-image`, `--install-template-deps`) on top of the existing `--agent` / `--template` / `--sandbox` / `--model` / `--image-name`. When stdin is not a TTY and a flag is missing for a prompt that would otherwise fire, init fails fast with a message naming the missing flag instead of crashing on the prompt library.

### Patch Changes

- 0b397a1: Strengthen the `simple-loop` and `sequential-reviewer` prompts so an empty pre-expanded `LIST_TASKS_COMMAND` result is treated as ground truth, not as a stale snapshot. The "do not re-query" hint now frames the filtered list as the sole source of truth, and the `# Done` completion criterion explicitly equates an empty list with completion. Prevents the agent from running its own unfiltered `gh issue list` when the filtered list is `[]`.
- c6880a4: Fix `createSandbox` (and `createWorktree`) reusing a stale worktree when called twice for the same named branch. A reused worktree holds a local copy of the branch that never moves on its own, so a re-run loop (review → push fixes → re-run) was reading stale code even though `origin/<branch>` had moved ahead.

  On the **clean** worktree-reuse path of the **branch** strategy, sandcastle now runs `git fetch origin <branch>` followed by `git merge --ff-only origin/<branch>` so the worktree picks up new upstream commits. The refresh only runs when it is provably safe — clean tree and strictly behind origin. **Dirty**, **diverged** (unpushed commits), or **fetch fails** (offline) → skip the refresh, reuse as-is, log why. Fetch failure is non-fatal and never breaks the run. First creation, the merge-to-head strategy, and the head strategy are untouched. See ADR 0003 for the full rationale.

## 0.6.6

### Patch Changes

- ddc26ba: Add `completionTimeoutSeconds` to handle agents that emit the completion signal but never exit. When an agent prints `<promise>COMPLETE</promise>` (or any configured `completionSignal`) but a child process it spawned — a `gh`/git subprocess, a long-lived MCP server, etc. — keeps the exec's stdout pipe open, the parent never reaches EOF. Previously the run waited the full `idleTimeoutSeconds` (default 10 minutes) before failing with `AgentIdleTimeoutError`, discarding any commits the agent had already made. The orchestrator now scans buffered output as it streams, and once a completion signal is detected it swaps the idle timer for a shorter **completion timeout** (default 60 seconds). On expiry the iteration resolves successfully with a warning, `result.commits` and `result.completionSignal` are populated, and session capture runs as normal. The timer resets on every subsequent output line so trailing data (Codex `turn.completed` usage, Claude Code terminal `result`, structured-output tags emitted after the marker) is still captured. A clean process exit always wins the race, so healthy runs gain zero added latency. The new `completionTimeoutSeconds` option (also accepted by `createSandbox()` and `createWorktree()` runs) tunes the window; it is independent of `idleTimeoutSeconds` and is not clamped against it. See ADR 0019.
- e078db5: `Sandbox.run()` (from `createSandbox()`) and `Worktree.run()` (from `createWorktree()`) now emit the run-complete status line and the `Context window: NNNk` line for each iteration with usage data, mirroring the behaviour of the top-level `run()` entry point. Previously these lines only showed up from `run()`, so callers using the lower-level wrappers never saw the completion status or token-count summaries even when usage was available.
- 932aa70: Add resume support to the `pi()` agent provider. Pi sessions captured during a run can now be continued via `RunResult.resume(prompt)` or `run({ resumeSession: "<id>" })`, mirroring Claude Code and Codex. Pi's JSONL session under `~/.pi/agent/sessions/--<encoded-cwd>--/<timestamp>_<id>.jsonl` is captured to the host with its header `cwd` rewritten and resumed back into the sandbox via `pi --session <id>`. Session capture defaults to on; opt out with `pi("model", { captureSessions: false })`. Pi's print-mode `--no-session` flag is no longer hard-coded so iterations are persisted by default.
- 1201b4d: Add a `thinking` option to the `pi()` agent provider. Pass `pi("model", { thinking: "high" })` to forward `--thinking <level>` to the pi CLI. Accepted levels: `"off"`, `"minimal"`, `"low"`, `"medium"`, `"high"`, `"xhigh"`.
- b9b9712: Add typed diagnostics to prompt-expansion errors so a downstream orchestrator can branch on them programmatically instead of parsing the message. `PromptExpansionTimeoutError` now carries `elapsedMs` (the wall-clock time the shell expression actually ran before timing out, measured at the throw site) alongside the existing `timeoutMs`; `PromptError` carries an optional `exitCode` when the failure was a non-zero exit from a `` !`command` `` expansion. Both values are reflected in the formatted error message so a human reading the log can tell a 30s contention timeout from an instant auth failure. Follows ADR-0020 (fail-fast prompt expansion); no retry behaviour changes.
- 72637ae: Replace the `SessionStore`-based public API with pure JSONL transfer helpers. The previous `hostSessionStore`, `sandboxSessionStore`, `codexHostSessionStore`, `codexSandboxSessionStore` exports and the `SessionStore` type were the implementation seam used internally to read/write agent session files. They are now removed in favour of pure-string helpers — `transferClaudeSession(jsonl, fromCwd, toCwd)` and `transferCodexSession(jsonl, fromCwd, toCwd)` — that rewrite a session JSONL without touching the filesystem. Path helpers (`claudeHostSessionPath`, `claudeSandboxSessionPath`, `encodeProjectPath`) and the host-side scan utilities (`findClaudeSessionOnHost`, `findCodexSessionOnHost`, `HostSessionLookup`) are exposed instead, so callers building a custom `AgentSessionStorage` do their own file I/O at the call site. The built-in `claudeCode()` and `codex()` providers are unchanged for end users — only direct consumers of the removed store factories need to migrate.
- 58f335f: Add `RunResult.fork(prompt, options?)` as the sibling of `RunResult.resume()` for fan-out workflows. Both run exactly one iteration that continues from the last captured agent session, but `.fork()` leaves the parent session JSONL intact and writes the child under a new session id — the underlying mechanism is `claude --resume <id> --fork-session` for Claude Code and `codex exec fork <id>` for Codex. `fork` is present only on results from providers with `sessionStorage` (Claude Code, Codex).

  Fork isolates the agent session only — not the branch, worktree, or sandbox. Safe concurrent fan-out (`Promise.all([r.fork(a), r.fork(b)])`) requires giving each child a distinct branch via `branchStrategy: { type: "branch", branch: "..." }`; the default `head` and `merge-to-head` strategies are not safe for concurrent forks. See ADR 0018 for the design rationale and the fan-out caveat.

  Also: `generateTempBranchName` now appends a 6-hex-char random suffix to its `sandcastle/<YYYYMMDD-HHMMSS>` format. The previous second-granularity timestamp collided under any concurrent invocation, not just fork.

- b46dae7: Fix `syncOut` failing on the second run against the same isolated sandbox. `git am` rewrites SHAs on the host, so on every run after the first the previous host `HEAD` was unknown to the sandbox and `git format-patch hostHead..HEAD` aborted with `fatal: Invalid revision range`, losing the run's commits when the sandbox was torn down.

  `syncOut` now tracks the last-synced commit in a sandbox-owned ref `refs/sandcastle/sync-base` and uses it as the patch base, falling back to host `HEAD` only when the ref is absent (run 1). The same ref is read by `SandboxLifecycle` via the new exported `countCommitsToSync` helper, fixing the related "No commits to sync out" misreport on run 2+. See ADR 0017.

## 0.6.5

### Patch Changes

- 0b2ec99: Detect the host package manager (npm, pnpm, yarn, or bun) during `sandcastle init` and use it for the install commands shown in the next steps. For templates that import `zod` on the host (the planner templates), init now offers to install it with the detected package manager when it isn't already declared — preventing the `ERR_MODULE_NOT_FOUND: Cannot find package 'zod'` crash on the first run.

## 0.6.4

### Patch Changes

- 157dafc: Add a hint to the `sequential-reviewer` and `simple-loop` implement prompts noting that the issue list is already filtered and discouraging an unfiltered re-query, so the agent is less likely to bypass the configured label filter when the list is empty.

## 0.6.3

### Patch Changes

- 1a7e2f5: Add a "Custom" issue tracker option to `sandcastle init`. Selecting it scaffolds the project in a deliberately broken-until-configured state plus a `.sandcastle/SETUP_ISSUE_TRACKER.md` prompt you feed to your coding agent, which wires up your own issue tracker by editing the scaffolded files in place. Init skips the image build for this option (the Dockerfile is intentionally unfinished) and prints a per-agent setup command in the next steps.
- 8f79a12: Use the scoped package name (`@ai-hero/sandcastle`) in the quick-start docs so `npx` resolves this package rather than the unrelated unscoped `sandcastle` package on npm. Also refresh the docs site getting-started page, which referenced removed `sandcastle init`/`sandcastle run` commands.
- b7595bc: Rename the "backlog manager" concept to "issue tracker" across `sandcastle init` — the selection prompt now reads "Select an issue tracker:", and the generated Dockerfile placeholder is `{{ISSUE_TRACKER_TOOLS}}`. Pure rename with no behaviour change.

## 0.6.2

### Patch Changes

- b141975: The `codex()` agent provider now surfaces per-iteration token usage from its `turn.completed` stream events, so the `Context window: NNNk` line is reported for Codex runs (previously only Claude Code). Codex's `{ input_tokens, cached_input_tokens, output_tokens }` shape is mapped onto Sandcastle's usage model with the cached portion counted as cache-read tokens, avoiding double-counting in the display. Usage flows directly from the stream, so it works even when session capture is disabled or there is no bind-mount.

## 0.6.1

### Patch Changes

- e2c5431: `copilot()` agent provider now parses the `copilot --output-format json` JSONL stream. Text deltas (`assistant.message_delta`), `bash` tool calls (`tool.execution_start`), the final assistant message (`assistant.message`), and the session id (terminal `result` event) are surfaced as `StreamEvent`s, so the Orchestrator's `result.stdout`, `logging.onAgentStreamEvent` timeline, and stderr-empty error fallback now work for Copilot the same as they do for Claude Code, Codex, and Pi. Previously `parseStreamLine` was a no-op.
- d0afa21: Make planner branch names deterministic. The parallel-planner and parallel-planner-with-review templates previously asked the agent to assign a branch name in the format `sandcastle/issue-{id}-{slug}`, where the slug was re-derived on every planning iteration. Because each iteration runs a fresh agent, this produced a different branch each time, forking new branches off HEAD and discarding accumulated progress. The format is now the deterministic `sandcastle/issue-{id}`, so re-planning the same issue resumes the existing branch.
- abac106: Fix `resumeSession` precheck false-negative for the no-sandbox provider. When running on the host with no sandbox, the agent writes its session in place under a cwd-derived directory that Sandcastle was reconstructing from the host repo path — missing the worktree path, symlink-resolved paths (e.g. macOS `/tmp` → `/private/tmp`), and the agent's `.`→`-` encoding. The precheck now locates the session by its unique id via a new `findByIdOnHost` capability on `AgentSessionStorage`, so no-sandbox resume works regardless of how the agent encodes its cwd. Sandboxed (docker/podman) runs are unchanged.
- f34bf0a: Add a `copilot` agent provider for [GitHub Copilot CLI](https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli) (`@github/copilot`). Use it like the other agent factories: `copilot("claude-sonnet-4.5")`. Authentication is via `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, or `GITHUB_TOKEN`. `sandcastle init` now offers GitHub Copilot CLI as an agent option, with a Dockerfile that installs the CLI via `npm install -g @github/copilot`.
- 6bcaa7a: The `parallel-planner` and `parallel-planner-with-review` init templates now parse the planner's `<plan>` output with `Output.object` and a Zod schema instead of a bespoke regex helper. The templates depend on Zod, but any [Standard Schema](https://standardschema.dev) validator (Valibot, ArkType, …) works; `sandcastle init` now reminds you to install one. A missing tag or malformed plan JSON now throws `StructuredOutputError`.
- f64e203: Fix the `sequential-reviewer` template processing the entire backlog in a single pass: the implementer now runs for one iteration so each outer loop handles one issue on its own branch, and the loop stops once the backlog is exhausted. Also fix the empty review diff in both `sequential-reviewer` and `parallel-planner-with-review` templates — `review-prompt.md` now diffs the branch against `{{TARGET_BRANCH}}` (the fork point) instead of `{{SOURCE_BRANCH}}`, which equals the branch itself and always produced an empty diff.
- 6165660: Share a single `SIGINT`/`SIGTERM`/`exit` handler across sandboxes. Previously every `createSandbox()`, `docker()`, and `podman()` sandbox added its own process signal listeners, so running more than ~5 concurrent sandboxes tripped Node's `MaxListenersExceededWarning`. Cleanup now routes through one shared registry that installs a single listener per event and fans out to each sandbox's teardown.

  Behavior change on interrupt: with a Docker/Podman sandbox, the container's signal handler used to call `process.exit` before `createSandbox()`'s handler ran, so the "Worktree preserved" recovery guidance was silently skipped. The shared handler runs every teardown (container removal **and** the guidance) before exiting once with code 1, so the guidance now prints on `Ctrl-C`.

- 46eb483: Fix worktree creation failing under non-English git locales. `WorktreeManager` matched git's human-readable stderr (e.g. "invalid reference") to decide control flow, but git localizes those strings, so in a non-English locale the new-branch fallback never fired and worktree creation broke outright. Git is now invoked with `LC_ALL=C` so its messages are always English and machine-stable.

## 0.6.0

### Minor Changes

- bc9216f: Add a `cursor()` agent provider. Cursor is selectable during `sandcastle init` (with a provider-specific Dockerfile and `CURSOR_API_KEY` env scaffold) and importable directly as `cursor(model, options?)`. Print mode runs the Cursor Agent CLI with `--output-format stream-json`, passing the prompt as a positional argument (guarded against the argv size limit) and parsing Cursor's top-level `tool_call` events. Cursor is non-resumable (no filesystem-backed session storage), consistent with ADR 0012/0016.

### Patch Changes

- 8562a7e: Fix the Beads `CLOSE_TASK_COMMAND` template, which passed the completion message as a positional argument (`bd close <ID> "Completed by Sandcastle"`). `bd close` parsed it as a second issue ID and errored. It now uses the `--reason=` flag.
- 825aadf: Fix `RangeError: Invalid string length` crash on long agent runs. When streaming `exec` output via `onLine`, sandbox providers accumulated every line and joined them into one string at completion; past V8's ~512MB max string length this threw inside a `close` event handler — an uncaught exception that bypassed `Promise.allSettled` and took down the whole run, including parallel pipelines. Streamed stdout and stderr are now kept in a bounded rolling tail (default 64KiB, configurable per provider via `maxOutputTailChars`). Live output to `onLine` is unaffected.
- 73e9e7c: Add `"xhigh"` to the `ClaudeCodeOptions.effort` union to match the Claude CLI's `--effort` levels.
- 746e0ca: Add resume support for the Codex agent provider and move session storage behind provider-owned session stores.

  The per-provider session transfer is now owned by the provider's `sessionStorage.transfer` (ADR 0012). The free `transferSession` export is removed from the public API — agent providers apply their own format-specific `cwd` rewriting internally.

- 2318bb4: Add a `devices` option to the Docker and Podman sandbox providers that maps to `--device` flags, exposing host devices to the container (e.g. `/dev/kvm`). Each entry is a full device spec in `host[:container[:permissions]]` form; when omitted, no `--device` flags are added. SELinux `--security-opt` handling is intentionally out of scope and left to the user.
- c878b14: Add a `cpus` option to the Docker and Podman sandbox providers that maps to the `--cpus` flag on `docker run` / `podman run`, limiting the CPU resources available to the container. Accepts fractional values (e.g. `1.5`); when omitted, the container is left unconstrained.
- b233f40: Expose more sandbox lifecycle timeouts via the `Timeouts` interface. In addition to `copyToWorktreeMs`, you can now override `gitSetupMs` (in-sandbox git setup commands, default 10 000 ms), `commitCollectionMs` (collecting the run's commits, default 30 000 ms), and `mergeToHostMs` (merging a temp branch back to the host branch, default 30 000 ms). These are accepted anywhere `timeouts` already is — `run()`, `createSandbox()`, `interactive()`, and `createWorktree()`. Unset keys keep their defaults.
- 702c761: Fix `sandcastle init` ignoring the selected sandbox provider in the generated main file. Choosing Podman now rewrites the `docker` import and `docker()` call sites to `podman`, instead of always scaffolding `docker`.
- 18ae734: Expand the generated `.env.example` comment for `GH_TOKEN` (GitHub Issues backlog manager) to link the fine-grained token creation page and list the required repository permissions: Issues (Read and write) and Metadata (Read).
- 15d70ef: Add a `groups` option to the Docker and Podman sandbox providers that maps to `--group-add` flags, granting the container user supplementary group membership (e.g. for a bind-mounted Docker socket). Accepts group names or numeric GIDs; when omitted, no `--group-add` flags are added.
- cd5fd13: Fix `sandcastle docker build-image` / `podman build-image` failing on macOS hosts. The generated Dockerfile now aligns the agent UID/GID with `groupmod -o` / `usermod -o` (`--non-unique`), so a host GID that collides with a reserved GID in `node:22-bookworm` (notably macOS's primary group `staff` = GID 20, occupied by `dialout`) no longer aborts the build with `GID '20' already exists`. Existing scaffolds need to re-run `sandcastle init` or add `-o` to the `groupmod`/`usermod` line by hand.
- f1d5ddc: Fix worktree management on Windows by normalizing path separators. `git worktree list` reports paths with forward slashes even on Windows, while `node:path.join` uses backslashes — so `create()` would misclassify a reusable managed worktree as an external one and throw "already checked out", and `pruneStale()` would treat every active worktree as orphaned and delete it out from under running sandboxes. Path comparisons now normalize separators before matching.
- bca035e: Add an `agent` option to `opencode()`, mapping to OpenCode's own `--agent` flag (e.g. `opencode("model", { agent: "build" })`). It selects a named agent/mode inside OpenCode for both headless (`run`) and interactive invocations, and is distinct from Sandcastle's `--agent` provider selector.
- 1e23181: Fix dropped OpenCode output. The print command now passes `--format json` so OpenCode emits the structured event stream the parser consumes — previously it emitted plain text, so the parser received nothing and live output, tool calls, and the session ID were all dropped. `--dangerously-skip-permissions` is now passed in the sandbox so runs no longer hang on permission prompts. `parseStreamLine` surfaces assistant text and the final result from `text` events, tool calls from `tool_use` events (`bash`, `webfetch`, `task`, with a JSON fallback for other tools, gated on the completed status), the session ID from `step_start`, and error messages from `error` events.
- a3f1c04: Fix orphaned worktrees when sandbox start fails (e.g. a missing Docker image). `run()`, `createSandbox()`, and `interactive()` now remove the freshly-created worktree if any setup step after worktree creation fails, instead of leaving it behind to require a manual `git worktree remove --force`. Covers all three worktree-creating branch strategies for bind-mount, isolated, and no-sandbox providers.
- 0b74ab6: Raise the GitHub Issues backlog manager's list command to `--limit 100` so the parallel planner sees the full backlog instead of `gh`'s default 30, preventing foundation issues from being silently truncated out of the dependency graph.
- fbad1a4: Retry transient git setup exec failures during `withSandboxLifecycle`. Under heavy parallelism the `git config` / `git rev-parse` commands run at sandbox start could fail with exit 126 (`cannot exec`) or 137 (killed) from a momentary container exec race rather than a real git error. These are now retried (each attempt still bounded by the existing per-command timeout); genuine non-transient git failures and hangs still fail fast. `ExecError` also gains an optional `exitCode` field carrying the failing command's exit code.
- 8aee234: Add a `--sandbox` flag to `sandcastle init` to select the sandbox provider (`docker` or `podman`) non-interactively, mirroring `--agent`.
- 87285a7: Fix `syncOut` deleting the entire `.sandcastle` directory after a successful sync. Cleanup of temporary patch artifacts removed the whole `.sandcastle` directory once `patches/` was empty, wiping tracked files (e.g. `Dockerfile`, config) from the synced worktree. It now removes only the `patches/` directory.

## 0.5.12

### Patch Changes

- 581dc80: `StructuredOutputError` now carries `sessionId` and `sessionFilePath` from the run that produced the failed output, so callers can resume that session with feedback to re-emit corrected output instead of repeating the work.

## 0.5.11

### Patch Changes

- 5ac972a: Bump default Claude Code model from `claude-opus-4-6` to `claude-opus-4-7`.
- 7cefd7c: Allow `noSandbox()` in `run()` and `createSandbox()`. Previously it was only accepted by `interactive()`. Use this when running Sandcastle from inside an already-isolated environment (containerized CI, VM, sandbox host) and you want the agent to operate directly on the host without a nested container.

## 0.5.10

### Patch Changes

- 95d63a4: Apply `:z` SELinux label by default on Docker bind mounts, matching the existing Podman behavior. Adds `selinuxLabel` option to `DockerOptions` (`"z"` | `"Z"` | `false`, default `"z"`). Extracts shared `formatVolumeMount` from Podman provider into `src/mountUtils.ts` so both providers use the same volume-mount formatter.
- 9bf43df: Auto-create parent directories for file-target bind mounts under `/home/agent`. When a user mount targets a single file whose sandbox-side parent directory may not exist in the image (e.g. `/home/agent/.codex/auth.json`), both Docker and Podman providers now run `mkdir -p` + `chown` on the parent at container start. File mounts whose parent is outside `/home/agent` fail at config time with a clear error and remediation guidance.
- adbb3cc: Add `variant` option to the `opencode` agent provider for controlling reasoning effort via opencode's `--variant` CLI flag.

## 0.5.9

### Patch Changes

- 1b742cb: Replace hardcoded "GitHub issues" language in simple-loop and sequential-reviewer templates with backlog-agnostic wording so scaffolded projects read correctly regardless of the chosen backlog manager.
- a85d6c0: Add Docker UID alignment via build-arg and pre-flight diagnostic. Dockerfile templates now accept `AGENT_UID`/`AGENT_GID` build-args (default 1000) and `sandcastle docker build-image` defaults them to the host UID/GID. The Docker provider gains `containerUid`/`containerGid` options and a pre-flight `docker image inspect` check that catches UID mismatches before container start. See ADR-0014.
- 856e6b7: fix: unescape `\n`, `\r`, `\t`, and `\\` in double-quoted `.env` values to match standard dotenv semantics
- 77590d0: fix: sequential-reviewer template uses createSandbox so implementer and reviewer share a branch

  The sequential-reviewer template previously used `merge-to-head` for the implementer, which merged the temp branch into HEAD and deleted it. The reviewer then tried to create a worktree for the host branch (e.g. `main`), which was already checked out — causing a git worktree conflict.

  Restructured to use `createSandbox()` with an explicit named branch, so both the implementer and reviewer run in the same sandbox on the same branch. This matches the pattern used by the parallel-planner-with-review template.

- c9f8348: Fix Docker mount failures on Windows hosts by switching from `-v host:sandbox` to `--mount type=bind,source=...,target=...` format (avoiding colon ambiguity with drive letters), and adding missing `patchGitMountsForWindows` calls in `createSandbox` and `createSandboxFromWorktree` code paths.
- 0fd2e74: Add structured output support: `Output.object({ tag, schema })` and `Output.string({ tag })` extract typed, validated payloads from agent stdout. Adds `output` option to `RunOptions` with overloaded return type, `StructuredOutputError` for extraction failures, and entry-time validation for `maxIterations === 1` and tag-in-prompt checks.

## 0.5.8

### Patch Changes

- 7400ead: Add a short hint to the `parallel-planner` and `parallel-planner-with-review` plan prompts noting that the issues list is already filtered, so the planner agent is less likely to requery and pick up issues outside the configured filter.
- 21b6442: Fix Windows hosts emitting backslash separators for in-container paths during session capture/resume and `copyPaths`. `sandboxSessionStore`, `defaultSessionPathsLayer`, and `startSandbox`'s `copyPaths` now use POSIX joins for paths that target the Linux container, so `docker cp` / `podman cp` no longer reject them on Windows.

## 0.5.7

### Patch Changes

- 904ad82: Fix `PromptError: Prompt argument "{{TASK_ID}}" has no matching value in promptArgs` thrown on every iteration of the `simple-loop`, `sequential-reviewer`, and `parallel-planner*` merge flows after `sandcastle init`. The `VIEW_TASK_COMMAND` and `CLOSE_TASK_COMMAND` registry values used to embed `{{TASK_ID}}`, which got baked into prompts whose runtime promptArgs do not include `TASK_ID`. They now use a plain `<ID>` placeholder for the agent to fill in from surrounding context.

## 0.5.6

### Patch Changes

- 54b5111: Add `timeouts.copyToWorktreeMs` option to override the host-to-worktree copy timeout (default: 60 000 ms).
- d8484ca: Surface fallback `cp -R` failures from `copyToWorktree` as a typed `CopyToWorktreeError` instead of silently swallowing them
- b6cc84f: Fix `WorktreeManager.pruneStale` deleting active worktrees when `.sandcastle` (or any ancestor of the repo directory) is a symlink. `git worktree list` returns canonicalized paths, so the un-canonicalized prefix never matched the active set and parallel `createSandbox()` calls would wipe each other's worktrees mid-run, surfacing as `spawn /bin/sh ENOENT`.
- 26920ca: Fix `branchStrategy.baseBranch` being silently dropped when calling `sandcastle.run()` with a worktree-based sandbox. New branches now correctly fork from the requested `baseBranch` instead of the host's HEAD.
- bbb0f39: Fix `encodeProjectPath` to handle Windows paths by replacing backslashes with hyphens and stripping drive-letter colons, producing a valid single directory-name component on Windows.
- b2123e4: Add optional `timeoutMs` field to hook objects, allowing per-hook timeout overrides with fallback to the default 60s
- a658fcc: Update Quick Start install command to recommend `--save-dev` and note that Sandcastle is a dev/CI tool
- 425b77e: Use APFS clonefile (`cp -cR`) on macOS for copy-to-worktree instead of GNU `--reflink=auto`, giving Mac users instant copy-on-write on APFS volumes

## 0.5.5

### Patch Changes

- e868d2d: Fix `createWorktree` failing with "already exists" when reusing a preserved mid-rebase worktree. Collision detection now also matches by target path, covering the detached-HEAD state during an in-progress rebase.

## 0.5.4

### Patch Changes

- 9c8516d: Surface agent error details in `AgentError` when stderr is empty. Error events emitted to stdout by Codex and Pi, plus OpenCode's result text, are now parsed and included in the error message instead of being dropped.
- b2cc893: Show context window size per iteration in the run summary. Each iteration with usage data emits a `Context window: NNNk` line (tokens rounded up to the nearest 1000) in both terminal and log-to-file mode.
- 2843c1b: Support `baseBranch` when creating sandboxes, so new branches can be forked from a specified ref. Available both on `createSandbox` and in the named branch strategy.
- d860e84: Fix Beads Dockerfile build failure on arm64 hosts (e.g. Apple Silicon). The image now builds on both amd64 and arm64.
- fdd9b9e: Fix built-in review prompt templates so they respect the configured source branch instead of always diffing against `main`.
- cfbeb67: Fix parallel-planner-with-review template to capture reviewer result and merge commits from both implementer and reviewer runs
- eb03260: Fix transient worktree creation failure when `branch.autoSetupMerge` or `push.autoSetupRemote` is enabled globally
- 4032e64: Inline prompts (`prompt: "..."`) are now passed to the agent literally — no `{{KEY}}` substitution, no `` !`command` `` expansion, no built-in `{{SOURCE_BRANCH}}` / `{{TARGET_BRANCH}}` injection. Fixes #453: callers that build inline prompts from arbitrary content (issue bodies, PR descriptions) no longer fail when that content happens to contain `{{...}}`. Passing `promptArgs` alongside an inline prompt is now an error; use `promptFile` to opt into template behavior.
- 6bc4d74: Fix `PromptPreprocessor` executing `` !`...` `` patterns that arrive via `promptArgs` substitution. Argument values are now treated as inert data: only shell blocks written in the raw template are executed. Previously, any caller passing text through `promptArgs` (issue titles, bodies, docs excerpts, etc.) could hit spurious command execution — or, with untrusted inputs, remote shell execution — because the preprocessor scanned the fully-assembled prompt after substitution.
- 359907e: Add `onAgentStreamEvent` option to `logging` in log-to-file mode. The callback receives each `text` chunk and `toolCall` emitted by the agent, with the iteration number and a timestamp, so callers can forward the agent's output stream to an external observability system. Errors thrown by the callback are swallowed so a broken forwarder cannot kill the run.
- ce1bf1b: Support tilde expansion in `sandboxPath` for Docker and Podman mount configs.

  Users can now write `sandboxPath: "~/.npm"` and it expands to `/home/agent/.npm` inside the sandbox. The expansion uses the provider's declared `sandboxHomedir` (`"/home/agent"` for Docker and Podman). Using `~` in `sandboxPath` with a provider that has no `sandboxHomedir` throws a descriptive error at mount resolution time.

## 0.5.3

### Patch Changes

- 2e7147b: Show commit-aware sync logs only for isolated sandboxes. Displays "Syncing N commit(s) to host" when commits exist or "No commits to sync out" when there are none, instead of the generic "Syncing changes to host" message. Bind-mount providers no longer show sync logs since sync-out only applies to isolated sandboxes.
- b0d5400: Fix git worktree mounts broken on Windows hosts (issue #410). On Windows, the parent `.git` directory is now mounted at a deterministic POSIX path inside the sandbox, and the worktree's `.git` file is patched with a corrected `gitdir:` path that resolves inside the Linux container.

## 0.5.2

### Patch Changes

- 1c71374: Add AbortSignal support for cancelling runs and interactive sessions. Pass `signal` to `run()`, `interactive()`, `Sandbox.run()`, `Sandbox.interactive()`, or any Worktree equivalent. Aborting kills the in-flight agent subprocess; handles remain usable for subsequent calls. Lifecycle hooks (`host.onWorktreeReady`, `host.onSandboxReady`, `sandbox.onSandboxReady`) are also cancelled when the signal fires.
- 148905b: Expose per-iteration token usage on `IterationResult` via a new `usage?: IterationUsage` field. Returns raw token counts (`inputTokens`, `cacheCreationInputTokens`, `cacheReadInputTokens`, `outputTokens`) for Claude Code runs. Non-Claude agent providers return `undefined`.
- 95ef2bd: Fix Codex agent provider not logging output during runs.
- 6ca70c1: Fix session resume failing with `docker cp (in) failed` / `podman cp (in) failed` when the sandbox's project directory didn't yet exist.
- 8d4e8ef: Fix Windows paths breaking Docker/Podman volume mounts. Backslashes in host paths and Windows-style sandbox paths are now normalized before reaching the container runtime.
- a971e1e: Faster sandbox startup — remove the recursive `chown` that ran on every Docker and Podman container start. Add `containerUid`/`containerGid` options to the Podman provider for controlling in-container ownership.
- 49c461e: Fix duplicate command entries appearing in the task log. Each command now appears once (with its token count).
- a2dff20: Remove `throwOnDuplicateWorktree` option; worktrees are now always reused — clean worktrees log a message, dirty worktrees log a warning.
- 51d668c: Fix runs failing when prompts exceed 128 KB on Linux. Prompts are now delivered via stdin instead of command-line arguments, avoiding the `execve(2)` argument size limit.
- 308a1f6: `Worktree.run()` now accepts `resumeSession` to resume a prior Claude Code session by ID, matching the existing support on top-level `run()`.

## 0.5.1

### Patch Changes

- ba6121e: Add a `cwd` option to `createSandbox()`, `createWorktree()`, `run()`, and `interactive()`. When provided, `cwd` replaces `process.cwd()` as the host repo directory used for worktrees, `.sandcastle/.env`, logs, patches, and git operations, letting you drive Sandcastle from outside the target repo. Relative paths resolve against `process.cwd()`; absolute paths pass through. A `CwdError` is raised when the path does not exist or is not a directory.
- f872268: Fix session capture, which always failed with "Could not find the file". Sandcastle was looking for session JSONLs under a `sessions/` subdirectory that Claude Code does not actually use.

## 0.5.0

### Minor Changes

- 800e743: Restructure hooks API to group by execution location (`host` vs `sandbox`). The old flat `hooks: { onSandboxReady }` shape is replaced with `hooks: { host?: { onWorktreeReady?, onSandboxReady? }, sandbox?: { onSandboxReady? } }`. Host hooks run on the developer's machine; sandbox hooks run inside the container. Breaking change (pre-1.0).

### Patch Changes

- 4515aa9: Add `copyFileIn` and `copyFileOut` methods to `BindMountSandboxHandle` for moving individual files between the host and the sandbox. Docker uses `docker cp`, Podman uses `podman cp`, and the new `testBindMount()` provider uses a plain filesystem copy.
- 3aa9d9a: Fix Podman sandbox failing on macOS when host UID differs from 1000 by chowning /home/agent to the host UID:GID after container start, matching Docker provider behavior.
- 0a84413: **Breaking:** Replace `RunResult.iterationsRun` with `RunResult.iterations: IterationResult[]`. Each `IterationResult` carries an optional `sessionId` extracted from Claude Code's stream-json init line. Consumers needing the iteration count should read `iterations.length`. Non-Claude agent providers produce `sessionId: undefined`. The same change applies to `OrchestrateResult`, `SandboxRunResult`, and `WorktreeRunResult`.
- 85eb071: Add session capture and resume for Claude Code:
  - **Capture:** after each iteration, the agent's session is saved to the host at `~/.claude/projects/<encoded>/sessions/<id>.jsonl` so it can be replayed or inspected locally with Claude Code's usual tooling. Adds `captureSessions` option to `claudeCode()` (default `true`) and `sessionFilePath` to `IterationResult`.
  - **Resume:** adds `resumeSession` option to `run()` for continuing a prior Claude Code conversation in a new sandbox run. Incompatible with `maxIterations > 1`.
  - Exposes the underlying `SessionStore` interface and `transferSession` helper for users who want to move sessions between the host and a sandbox directly.

## 0.4.8

### Patch Changes

- c8cfcc6: Add timeout to the isolated provider `copyPaths` loop in `startSandbox`. The entire copy loop is now wrapped with `withTimeout` (120s), producing a `CopyToWorktreeTimeoutError` on expiry, consistent with the per-step timeout pattern used elsewhere in the sandbox lifecycle.
- bab11e9: Add `network` option to Docker and Podman sandbox providers for custom container networking
- a2c580f: Make Dockerfile generation aware of the selected backlog manager. When "beads" is chosen, the Dockerfile installs beads CLI tools instead of GitHub CLI.
- a2fd5ad: Generate `.env.example` dynamically during `sandcastle init` based on selected agent and backlog manager instead of copying a static file from the template directory.
- 20741fe: Fix parallel-planner templates to use {{CLOSE_TASK_COMMAND}} placeholder instead of hardcoded "close the issue" language, and replace "GitHub issue" with backlog-agnostic wording
- b7880ec: Make `prompt`/`promptFile` optional in `interactive()` — when neither is provided, the agent TUI launches with no initial prompt (the full prompt pipeline is skipped).
- aea1131: Add per-step timeouts across the sandbox lifecycle. Every lifecycle step is now wrapped with `Effect.timeoutFail` via a `withTimeout` utility, producing a step-specific tagged error on expiry. Breaking: `TimeoutError` renamed to `AgentIdleTimeoutError` with `timeoutMs` field replacing `idleTimeoutSeconds`.
- c261079: Support relative paths in MountConfig for bind-mount sandbox providers. `hostPath` relative paths resolve from `process.cwd()`, and `sandboxPath` relative paths resolve from the sandbox repo directory.
- d13acc3: Remove unnecessary `copyToWorktree` and `branchStrategy` from planner and merger agents in parallel planner templates. These lightweight agents (maxIterations: 1) now default to head mode, avoiding the overhead of copying node_modules into worktrees.
- 0f8a99a: Remove semaphore concurrency limiter from parallel-planner-with-review template. Issue pipelines now run concurrently via Promise.allSettled without a concurrency cap, matching the parallel-planner template.
- bf23e83: Rename workspace terminology back to worktree across the codebase. All public API types and functions renamed from `Workspace*` to `Worktree*` (e.g. `createWorktree()`, `Worktree`, `WorktreeBranchStrategy`). `copyToWorkspace` renamed to `copyToWorktree`. `sandboxWorkspacePath` renamed to `sandboxRepoPath` and `SANDBOX_WORKSPACE_DIR` to `SANDBOX_REPO_DIR` for sandbox-internal paths. Source files renamed accordingly (`WorktreeManager.ts`, `CopyToWorktree.ts`, `createWorktree.ts`).

## 0.4.7

### Patch Changes

- 6d0c1fb: Make `sandbox` optional in `InteractiveOptions`, defaulting to `noSandbox()`

## 0.4.6

### Patch Changes

- fdeccd4: Change agent provider `buildPrintCommand` and `buildInteractiveArgs` to accept an options object `{ prompt, dangerouslySkipPermissions }` instead of a bare prompt string. The `claudeCode()` factory now conditionally includes `--dangerously-skip-permissions` based on the boolean.
- f413493: Add backlog manager selection to `sandcastle init` (GitHub Issues or Beads). All templates use placeholders (`{{LIST_TASKS_COMMAND}}`, `{{VIEW_TASK_COMMAND}}`, `{{CLOSE_TASK_COMMAND}}`) replaced at scaffold time with the correct commands for the chosen manager. Parallel-planner uses `{ id: string }` instead of `{ number: number }` in plan JSON, `TASK_ID` instead of `ISSUE_NUMBER` in prompt args, and raw IDs in log output. Selecting Beads skips the "Create Sandcastle label" step.
- 0e2e5fe: Fix `sandcastle init` to strip `--label Sandcastle` from scaffolded prompt files when user declines label creation
- f413493: Add `interactive()` API for launching interactive agent sessions inside sandboxes, replacing the old `interactive` CLI command. Includes the `sandbox.interactive()` method on `createSandbox()`, full prompt preprocessing (promptFile, shell expressions, argument substitution), all three branch strategies, `onSandboxReady` hooks, `copyToWorkspace` for worktree providers, env resolution, and `interactiveExec` on Docker and Podman providers. ClackDisplay now shows intro/summary and progress (creating worktree, copying files, starting sandbox, syncing, merging, commit collection) for interactive sessions.
- 29d224d: Add interactive arg collection for missing prompt arguments. When `interactive()` encounters `{{KEY}}` placeholders with no matching prompt argument, it prompts the user at the terminal via `@clack/prompts` text input. Built-in args (`SOURCE_BRANCH`, `TARGET_BRANCH`) are excluded from prompting. `run()` behavior is unchanged.
- 83a86f6: Add no-sandbox provider for interactive mode. `noSandbox()` runs the agent directly on the host with no container isolation — only accepted by `interactive()`, not `run()` or `createSandbox()`. The agent does not receive `--dangerously-skip-permissions`, so the user manages permissions themselves. Import from `@ai-hero/sandcastle/sandboxes/no-sandbox`.
- f413493: Fix Podman integration: rootless mode support with `--userns=keep-id` flag (configurable via `userns` option), pre-flight image existence check, Podman Machine detection on macOS/Windows, 5s timeout on signal handler cleanup, correct `:ro,z` syntax for SELinux-labeled readonly bind mounts, and `interactiveExec` for interactive agent sessions via `podman exec -it`.
- 0cde1a2: Add PodmanLifecycle module and `sandcastle podman build-image` / `sandcastle podman remove-image` CLI commands, mirroring the existing Docker CLI commands for Podman users.
- 530a8af: Fix Podman container crashes: rename base image's `node` user (UID 1000) to `agent` instead of creating a new user, so `--userns=keep-id` maps to the correct home directory owner. Override entrypoint in `podman run` to avoid double-sleep when the image already defines `ENTRYPOINT ["sleep", "infinity"]`.
- 8bcb78e: Add post-agent logging to withSandboxLifecycle for syncing, merging, and commit collection phases
- 1844288: Rename `copyToSandbox` option to `copyToWorkspace` across the public API (`run()`, `interactive()`, `createSandbox()`) and rename internal module `CopyToSandbox.ts` to `CopyToWorkspace.ts`. This aligns with the formalized distinction between "sandbox" (isolation boundary) and "workspace" (directory where the agent runs). No behavior changes.
- 35feb6f: Add sandbox provider selection (Docker / Podman) to `sandcastle init`. Selecting Podman writes `Containerfile` instead of `Dockerfile` and uses Podman-specific build commands.
- c54e389: Show per-command estimated token counts in the "Expanding shell expressions" taskLog after shell expressions resolve

## 0.4.5

### Patch Changes

- e84ffe3: Add a Codex `effort` option that forwards `model_reasoning_effort` to Codex for exec and interactive runs.

## 0.4.4

### Patch Changes

- 98d22da: Add `applyToHost` lifecycle callback to `SandboxInfo` so isolated providers can sync changes to the host worktree before host-side git operations. Fix `baseHead` recording to use the host worktree instead of the sandbox, ensuring correct commit collection after `syncOut` creates new SHAs via `format-patch`/`am`.
- be40c63: `createSandbox()` now uses the shared `startSandbox` helper, adding support for isolated sandbox providers (e.g. Vercel, Daytona). Each `run()` call syncs commits back to the host worktree via `applyToHost`.
- 0d393c9: Write SandboxError messages to the log file when run() fails in file-logging mode
- c0a4db3: Isolated sandbox providers now create worktrees, matching the bind-mount lifecycle. This enables proper branch strategy support (merge-to-head and named branches) and failure-mode worktree preservation for isolated providers.
- 973ed21: Run onSandboxReady hooks and shell expressions in parallel for faster environment setup
- 4f99506: Allow optional whitespace inside prompt argument placeholders so that both `{{ARG}}` and `{{ ARG }}` resolve identically

## 0.4.3

### Patch Changes

- e3fd351: Add `sudo` option to hook commands and `exec()` interface for running commands with elevated privileges inside sandboxes
- a30acb3: Strip matching surrounding quotes from .env file values so that `KEY="value"` and `KEY='value'` are parsed as `value` instead of including literal quote characters
- f1fdd4f: Log files now append between runs instead of overwriting. Each run writes a `--- Run started: <ISO timestamp> ---` delimiter header, preserving logs from previous runs of the same branch+agent combination.

## 0.4.2

### Patch Changes

- cd2a219: Fix templates crashing with "copyToSandbox is not supported with head branch strategy" by adding explicit `branchStrategy: { type: "merge-to-head" }` to all template `run()` calls that use `copyToSandbox`.
- 2cafddd: Use sandbox provider's `workspacePath` instead of hardcoded `/home/agent/workspace` for sandbox-side commands, fixing Vercel sandbox support where the workspace is at `/vercel/sandbox/workspace`.

## 0.4.1

### Patch Changes

- 0bb95e2: Add CODING_STANDARDS.md to reviewer-based templates (sequential-reviewer, parallel-planner-with-review) so the reviewer agent has concrete standards to enforce during code review.
- bb444af: Add optional `mounts` config to `docker()` and `podman()` providers for mounting host directories (e.g. package manager caches) into sandbox containers. Each mount supports `hostPath` (with `~` expansion), `sandboxPath`, and optional `readonly` flag. Throws a clear error if a host path does not exist.
- 16315da: Add Daytona isolated sandbox provider (`@ai-hero/sandcastle/sandboxes/daytona`)
- a8e7d72: Add OpenCode as a built-in agent provider. The `opencode()` factory returns an `AgentProvider` that invokes `opencode run` with raw stdout passthrough (no JSON stream parsing). Includes CLI registry entry, init scaffold with Dockerfile template, and documentation.
- 9d6dfba: Add `parallel-planner-with-review` template that combines parallel execution with per-branch code review using `createSandbox`. Also fix `maxIterations` defaults: sequential-reviewer reviewer 10→1, parallel-planner merger 10→1.
- 859f2f5: Add Podman sandbox provider (`sandcastle/sandboxes/podman`) as a bind-mount provider mirroring Docker's behavior with SELinux label support
- d917d69: Allow sandbox providers and agent providers to accept `env: Record<string, string>` at construction time. Provider env is merged with the `.sandcastle/.env` resolver output at launch, with provider values taking precedence. Agent and sandbox provider env must not have overlapping keys.
- 6192024: Add `throwOnDuplicateWorktree` option to `RunOptions` and `CreateSandboxOptions`. When set to `false`, a worktree collision reuses the existing worktree instead of failing. Defaults to `true` (current behavior).
- 22ec222: Add Vercel isolated sandbox provider (`sandcastle/sandboxes/vercel`) using `@vercel/sandbox` SDK
- 0d08a33: Buffer Pi provider text deltas before display to prevent one-word-per-line terminal output in stdout mode
- 448c9da: Support directories in `copyIn` for isolated sandbox providers and rename `copyOut` to `copyFileOut`
- c30f690: Derive CLI version from package.json instead of hardcoding it.
- 6e7738d: Fix sequential-reviewer template: replace broken prompt argument placeholders with self-contained issue selection and closure logic matching the simple-loop pattern
- a43cfe4: Merge `exec` and `execStreaming` into a single `exec` method with an optional `onLine` callback in options.

  **Breaking change (pre-1.0):** The `execStreaming` method has been removed from `BindMountSandboxHandle`, `IsolatedSandboxHandle`, and `SandboxService`. Use `exec(command, { onLine: (line) => ... })` instead.

  **Migration:** Replace `handle.execStreaming(cmd, onLine, { cwd })` with `handle.exec(cmd, { onLine, cwd })`.

- d1b75e4: Move `branchStrategy` from sandbox provider config to `run()` options. Branch strategy is now specified as an optional field on `RunOptions` instead of on provider factory functions like `docker()`. When omitted, defaults to `{ type: "head" }` for bind-mount providers and `{ type: "merge-to-head" }` for isolated providers. Using `{ type: "head" }` with an isolated provider now throws a clear runtime error.
- 8265b88: Remove Docker-specific language from JSDoc comments on provider-agnostic APIs
- 90c017d: Reset idle timer on any stdout line from the sandbox, not just parsed structured events. This prevents false idle timeouts for providers that emit non-JSON output (e.g. TUI-based agents).

## 0.4.0

### Minor Changes

- 40a756f: Replace `worktree` config with `branchStrategy` on the sandbox provider. Define `BranchStrategy` types (`head`, `merge-to-head`, `branch`) and wire them into bind-mount and isolated providers. `IsolatedSandboxProvider` exposes `branchStrategy` (defaulting to `{ type: "merge-to-head" }`), `testIsolated()` accepts a `branchStrategy` option, and TypeScript prevents `{ type: "head" }` on isolated providers at compile time. The deprecated `worktree` field on `RunOptions` and the `WorktreeMode` type have been removed. README documentation, code examples, the "How it works" section, and option tables have been updated to use `branchStrategy` terminology throughout.

### Patch Changes

- 6a16d69: Make chownInContainer non-fatal so sandbox startup doesn't crash when chown -R fails on macOS VirtioFS read-only bind mounts
- 105f1ef: Fix pi parser to handle current pi-mono JSON stream format
- 7bf0961: Remove TokenUsage feature from all providers and orchestrator. The TokenUsage interface, extractUsage helper, formatUsageRows function, and usage summary display have been deleted. ParsedStreamEvent's result variant no longer carries a usage field.
- c8df3a1: Point users to #191 for using Claude subscription instead of an API key in .env.example, README, and init CLI output

## 0.3.0

### Minor Changes

- 5b04e73: ### Breaking changes
  - `sandbox` is now a required option on `run()` and `createSandbox()`
  - `imageName` removed from top-level `RunOptions` and `CreateSandboxOptions` — image configuration now lives inside the sandbox provider (e.g. `docker({ imageName })`)
  - `docker()` factory is exported exclusively from `@ai-hero/sandcastle/sandboxes/docker`
  - `sandcastle build-image` and `sandcastle remove-image` are now `sandcastle docker build-image` and `sandcastle docker remove-image`

  ### New features
  - Pluggable sandbox provider abstraction with bind-mount and isolated provider types
  - `createBindMountSandboxProvider` and `createIsolatedSandboxProvider` factories
  - Filesystem-based test isolated provider
  - Git bundle sync-in for isolated providers
  - `copyToSandbox` support for isolated providers via `copyIn` after sync-in
  - Git format-patch/am sync-out for committed changes
  - Git diff/apply sync-out for uncommitted changes
  - Untracked file extraction via `copyOut` back to the host
  - Artifact persistence and recovery for failed sync-out (patches saved to `.sandcastle/patches/<timestamp>/`)

## 0.2.4

### Patch Changes

- 4d79ab9: Add optional `effort` parameter to `claudeCode()` for controlling Claude Code's reasoning effort level (`low`, `medium`, `high`, `max`)

## 0.2.3

### Patch Changes

- 01846be: Fix Docker sandbox failing when run from a git worktree. When `.git` is a worktree file (not a directory), also mount the parent repository's `.git` directory so git can resolve the repository inside the container.

## 0.2.2

### Patch Changes

- 008e539: Use `.mts` extension for scaffolded main file to fix ESM resolution in projects without `"type": "module"` in package.json. When the project's package.json has `"type": "module"`, the file is scaffolded as `main.ts` instead.

## 0.2.1

### Patch Changes

- fc62054: Fixed npm global install permission error in PI and Codex agent Dockerfiles by running `npm install -g` as root before switching to the `agent` user.

## 0.2.0

### Minor Changes

- 674e426: Add `{ mode: 'none' }` worktree variant that bind-mounts the host working directory directly into the sandbox container. No worktree is created, pruned, or cleaned up, and no merge step runs after iterations complete. Commits go directly onto the host's checked-out branch. `copyToSandbox` throws a runtime error with `mode: 'none'`. Both `SOURCE_BRANCH` and `TARGET_BRANCH` built-in prompt arguments resolve to the host's current branch.

### Patch Changes

- 77765bb: Add codex agent provider: `codex(model)` factory, stream parser for Codex CLI's `--json` JSONL output, Dockerfile template, init scaffolding, and CLI support
- 1f2134d: Add pi as a supported agent provider. `pi(model)` factory function is exported from `@ai-hero/sandcastle`. Pi's `--mode json` JSONL output is parsed correctly (message_update, tool_execution_start, agent_end events). `sandcastle init --agent pi` scaffolds a working setup with pi's Dockerfile and correct `main.ts`. `sandcastle interactive --agent pi` launches an interactive pi session.
- 3aff5f5: Refactor AgentProvider to runtime-only factory pattern. `run()` now requires `agent: claudeCode("model")` instead of `model: "..."`. The `claudeCode` factory and `AgentProvider` type are now exported from the package. Removed: `getAgentProvider`, `parseStreamJsonLine`, `formatToolCall`, `DEFAULT_MODEL` from public API.
- 75b4400: Bump default idle timeout from 5 minutes to 10 minutes to reduce spurious TimeoutError failures during long agent operations
- c62b429: Wire CLI interactive command for multi-agent support. The `interactive` command now accepts `--agent` and `--model` flags, uses the provider's `buildInteractiveArgs()` for docker exec, and displays the provider name in status messages.
- b1dd427: Add `createSandbox()` programmatic API for reusable sandboxes across multiple `run()` calls
- 54e76e0: Decouple init scaffolding from runtime providers. `envManifest` and `dockerfileTemplate` removed from `AgentProvider` interface. `sandcastle init` now has `--agent` and `--model` flags with interactive agent selection. Dockerfile templates owned by init's internal registry. Each template carries a static `.env.example` file copied as-is during scaffold. Scaffolded `main.ts` is rewritten with the selected agent factory and model.
- f35fa48: Log periodic idle warnings every minute of agent inactivity
- fabf0f7: Use run name instead of agent name in worktree and branch naming. When a `name` is provided to `run()`, worktree directories and temp branches now include the run name (e.g. `sandcastle/<name>/<timestamp>`) instead of the agent provider name. Renamed `sanitizeAgentName` to `sanitizeName`.
- cce183a: Replace top-level `branch` option on `RunOptions` with a `worktree` discriminated union that explicitly models two workspace modes: `{ mode: 'temp-branch' }` (default) and `{ mode: 'branch', branch: string }`. This is a breaking change — the old `branch` field is removed.

## 0.1.8

### Patch Changes

- 783b4cd: Base worktree cleanup on uncommitted changes rather than run success/failure.

  Previously, worktrees were always preserved on failure and always removed on success. Now the decision is based on whether the worktree has uncommitted changes (unstaged modifications, staged changes, or untracked files):
  - Success + clean worktree: remove silently (same as before)
  - Success + dirty worktree: preserve and print "uncommitted changes" message
  - Failure + clean worktree: remove and print "no uncommitted changes" message
  - Failure + dirty worktree: preserve with current preservation message

  `RunResult` now includes an optional `preservedWorktreePath` field set when a successful run leaves a worktree behind due to uncommitted changes. `TimeoutError.preservedWorktreePath` and `AgentError.preservedWorktreePath` are only set when the worktree is actually preserved (dirty), not on every failure.

## 0.1.7

### Patch Changes

- 5eef716: Inject `{{SOURCE_BRANCH}}` and `{{TARGET_BRANCH}}` as built-in prompt arguments. These are available in any prompt without passing them via `promptArgs`. Passing either key in `promptArgs` now fails with an error.
- 78ef034: Fix sandbox crash on macOS by setting `HOME=/home/agent` in the container environment. Previously, Docker's `--user` flag caused `HOME` to default to `/`, making `git config --global` fail with a permission error on `//.gitconfig`.
- fed9a66: Replace wall-clock timeout with idle-based timeout that resets on each agent output event.
  - Rename `timeoutSeconds` → `idleTimeoutSeconds` in `RunOptions` and `OrchestrateOptions`
  - Change default from 1200s (20 min) to 300s (5 min)
  - Timeout now tracks from last received message (text or tool call), not run start
  - Error message updated to: "Agent idle for N seconds — no output received. Consider increasing the idle timeout with --idle-timeout."

- b16e0e0: Support multiple completion signals via `completionSignal: string | string[]`. The result field `wasCompletionSignalDetected: boolean` is replaced by `completionSignal?: string` — the matched signal string, or `undefined` if none fired.
- 0f48ef8: Preserve worktree on failure (timeout, agent error, SIGINT, SIGTERM)

  When a run session ends in failure, the sandbox (Docker container) is removed but the
  worktree is now preserved on the host. A message is printed with the worktree path and
  manual cleanup instructions. On successful completion, both the sandbox and worktree
  are removed as before.

  `TimeoutError` and `AgentError` now carry an optional `preservedWorktreePath` field
  so programmatic callers can inspect or build on the preserved worktree.

## 0.1.6

### Patch Changes

- 1cd8bdb: Remove single-branch shortcut in parallel-planner template; always use the merge agent

## 0.1.5

### Patch Changes

- 1cd8bdb: Close GitHub issue when single-branch merge is performed directly in parallel-planner template

## 0.1.4

### Patch Changes

- 8e08f7e: Document custom completion signal in the Early termination README section
- 6f9d3be: Fix CLI option tables to show correct default `--image-name` as `sandcastle:<repo-dir-name>` instead of `sandcastle:local`
- 4c94c5f: Fix README incorrectly describing `.sandcastle/prompt.md` as a default for `promptFile`. Neither `prompt` nor `promptFile` has a default — omitting both causes an error. The `.sandcastle/prompt.md` path is a convention scaffolded by `sandcastle init`, not an automatic fallback.
- 0d93587: Include run name in log filename to prevent overwrites in multi-agent workflows. When `name` is passed to `run()`, it is appended to the log filename (e.g. `main-implementer.log` instead of `main.log`).
- 26683b5: Lead the API section with a simple run() example before the full options reference.
- 3e32b7b: Remove `sandcastle interactive` CLI command documentation from README
- 762642e: Remove stale `patches/` entry from scaffolded `.sandcastle/.gitignore`. Nothing in Sandcastle creates a `.sandcastle/patches/` directory — the worktree-based architecture eliminated patch-based sync.

## 0.1.3

### Patch Changes

- 8b43a04: Remove pnpm/corepack from default sandbox Dockerfile template. The base Node.js image already includes npm, so the `corepack enable` step is unnecessary overhead. All init templates now use `npm install` and `npm run` instead of pnpm equivalents.
- 925506d: Replace pnpm with npm in README documentation
- 74b3f3b: Replace pnpm with npm in scaffold templates. All generated prompt files and main.ts hooks now use `npm install` and `npm run` instead of pnpm, consistent with the project's migration to npm.

## 0.1.2

### Patch Changes

- 3ece5cb: Removed unused `mkdir -p /home/agent/repos` from Dockerfile template. The workspace is bind-mounted at `/home/agent/workspace`, so this directory was never used.

## 0.1.1

### Patch Changes

- 0f61f59: Filter issue lists by `Sandcastle` label in all templates. `sandcastle init` now offers to create the label on the repo.

## 0.1.0

### Minor Changes

- a5cff39: Hide `agent` option from public API. The `agent` field has been removed from `RunOptions` and the `--agent` CLI flag has been removed from `init` and `interactive` commands. Agent selection is now hardcoded to `claude-code` internally. The agent provider system remains as an internal implementation detail.

### Patch Changes

- f11fd90: Add JSDoc comments to all public-facing type properties: `RunResult`, `LoggingOption`, and `PromptArgs`.
- 1fc5e32: Add kitchen-sink `run()` example to README with inline JSDoc-style comments on every option. Also updates the `RunOptions` table to remove the hidden `agent` field, fix the `maxIterations` default (1, not 5), fix the `timeoutSeconds` default (1200, not 900), update the `imageName` default, and add the missing `name` and `copyToSandbox` fields. Removes the removed `--agent` flag from the `sandcastle init` and `sandcastle interactive` CLI tables.
- b713226: Migrate from npm to pnpm across the project (issue #168).
  - Added `packageManager: "pnpm@10.7.0"` to `package.json`
  - Generated `pnpm-lock.yaml` (replaces `package-lock.json`)
  - Updated CI and release workflows to use `pnpm/action-setup` and `pnpm` commands
  - Updated all template `main.ts` files to use `pnpm install` in `onSandboxReady` hooks
  - Updated all prompt files (`.sandcastle/` and `src/templates/`) to reference `pnpm run typecheck` and `pnpm run test`
  - Updated `README.md` development and hooks examples to use pnpm
  - Updated `InitService.ts` next-steps text to reference pnpm

- cd429c0: Replace --ff-only with regular merge for worktree merge-back (issue #162)

  When the agent finishes, Sandcastle now uses `git merge` instead of `git merge --ff-only` to integrate the temp branch back into the host branch. This allows users to make commits on the host branch while Sandcastle is running without causing merge-back failures. Fast-forward still happens naturally when the host branch hasn't moved; only the requirement that it _must_ fast-forward is removed.

- db3adec: Show run name instead of provider name in log-to-file summary (issue #160).

  When `name` is passed to `run()`, it now appears as the `Agent` value in the run summary instead of the internal provider name (`claude-code`). When no name is provided the provider name is used as before.

- df9fe6c: Surface tool calls in run logs (issues #163, #164, #165, #166).

  `parseStreamJsonLine` now returns an array of events per line. Assistant messages may produce `text` and/or `tool_call` items. Tool calls are filtered to an allowlist (Bash, WebSearch, WebFetch, Agent) with per-tool arg extraction, and displayed interleaved with agent text output. The Display service gains a `toolCall(name, formattedArgs)` method rendered as a dim-styled step in terminal mode and a plain log line in log-to-file mode.

- dbe5989: Update 'How it works' section in README to describe the worktree-based architecture, replacing the outdated sync-in/sync-out description. Also fix related references to sync-in/sync-out throughout the README.
