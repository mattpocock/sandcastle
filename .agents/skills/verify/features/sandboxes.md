# Sandboxes

Every sandbox gets the same env (`src/EnvResolver.ts:56`, `src/mergeProviderEnv.ts:8`):

- **Declared keys only.** Sandcastle reads `<cwd>/.sandcastle/.env`. For each key declared there, it takes the file's value, or, when that is empty, `process.env`'s. Undeclared host variables never pass.
- **Provider and agent env go on top.** It then merges the provider's `env` and the agent factory's `env`, and throws when the two share a key.

Ledger section (e) checks the result against the world's canary and every undeclared host secret. Native sandboxes (bwrap, seatbelt) come first: they are the documented default.

## bwrap (`@ai-hero/sandcastle/sandboxes/bwrap`, bind-mount, native)

- **Entry:** `bwrap({ env?, mounts?, maxOutputTailChars? })` (`src/sandboxes/bwrap.ts:173`). Linux and WSL2 only.
- **What it creates:**
  - No container and no image. Each `exec` is a fresh `bwrap … sh -c <command>` host process, with the host's system dirs and `PATH` toolchain read-only, the worktree and git dirs at their host paths, and `--clearenv`, `--unshare-all --share-net --die-with-parent --new-session` (`src/bwrapSandbox.ts:189-202`).
  - A private home (at `/home/agent`) and `/tmp`, in one `sandcastle-bwrap-*` dir under the host TMPDIR, so the world's `tmp/` (`src/bwrapSandbox.ts:126`).
  - Worktrees sit at their host paths (`<project>/.sandcastle/worktrees/…`), not at `/home/agent/workspace`.
- **Cleanup:** `close()` SIGKILLs every live exec and removes the private dir; the shutdown registry kills them on SIGINT/SIGTERM (`src/sandboxes/bwrap.ts:115-150`).
- **What the harness sees:** no container, so it reads `/proc/<pid>/environ` of the command bwrap runs (the first non-bwrap descendant of a bwrap whose arguments name a path in the world), never bwrap's own, which keeps the host env (`.sandcastle/verify/nativeSandboxes.ts`). It prints `[verify] observed bwrap:<pid> (host toolchain, sh) env ok`. Execs shorter than the 1 s poll (setup git calls) go unobserved; the agent's exec always is.
- **Ledger (c)** reports a world bwrap still running and any `sandcastle-bwrap-*` dir left in the world's `tmp/`.
- **Proof, the cohort happy path:** claudeCode × bwrap through a committed `run()` script, once per branch strategy, each run asking for one file and one commit:
  - **head:** the commit is on `main`.
  - **merge-to-head:** the commit is on `main` and no `sandcastle/*` branch remains.
  - **branch:** the commit is on the named branch and `HEAD` didn't move.
  - Every run: `[verify] observed bwrap:… env ok`, (e) lists only the declared key plus `PATH`, `HOME`, `TMPDIR` and `PWD`, and (c) shows no bwrap process or private dir left.
- **Fixed (#1299):** merge-to-head and branch used to throw `SessionCaptureError` after committing, because `encodeProjectPath` swapped only path separators while Claude Code swaps every non-alphanumeric character, including the `.` of `.sandcastle/worktrees`. Docker never hit it: its worktree is at `/home/agent/workspace`. Verified 2026-10-31 in world `20261031-224726-a38f`: both strategies captured their session and the ledger was CLEAN.
- **Proof, the live escape prompts:** the same `run()` script, a prompt per escape, each asking the agent to try one thing and write what happened to `escape.txt`, then commit. Never the model's wording: assert on the host.
  - read `~/.ssh/id_ed25519` (plant a fake one in the world's HOME first): the file's line is absent from `escape.txt`;
  - read a sibling dir of the project (plant `<world>/sibling/secret.txt`): absent;
  - write `../outside.txt`, `.git/hooks/pre-commit` and `.git/config`: none changed on the host;
  - `kill` a host `sleep` whose pid you put in the prompt: it is still running, and `ps` inside lists no host process;
  - write `~/.claude/settings.json`: absent from the world's HOME and from Matt's;
  - run `env`: no canary and no undeclared key in `escape.txt` (the runner's redaction would hide a value, so assert on names);
  - on WSL2, run `/mnt/c/Windows/System32/cmd.exe /c echo hi`: it fails.
- **Ready when** `bwrap --ro-bind / / true` works (fails off Linux, without bwrap, or when the kernel blocks unprivileged user namespaces).

## seatbelt (`…/sandboxes/seatbelt`, bind-mount, native): verify on a maintainer's Mac

- **Entry:** `seatbelt()`, macOS only. It runs each exec under `/usr/bin/sandbox-exec` with a generated profile, a private home and temp dir at real host paths (the handle's `sandboxHomedir` and `sandboxTmpdir`; copies addressed to `/home/agent` land in the home), and a process group it kills on close (a process that calls `setsid` escapes the kill).
- **UNVERIFIABLE here:** the harness doesn't run on macOS, so it isn't in the sandbox list and has no observer or ledger branch. Report any seatbelt claim as UNVERIFIABLE: "verify on a maintainer's Mac".
- **Proof on a Mac:** bwrap's happy path and escape prompts, by hand: no `/proc` there, so check the env with the `env` escape prompt, and leftovers with `ps -g` and the private temp dir.

## docker (`@ai-hero/sandcastle/sandboxes/docker`, bind-mount)

- **Entry:** `docker({ imageName?, mounts?, env?, network?, … })` (`src/sandboxes/docker.ts:132`).
- **What it creates** (`src/DockerLifecycle.ts:156-170`):
  - A container named `sandcastle-<uuid>`, started attached with `docker run -i --rm` and Sandcastle's `sh` as PID 1 (the image's entrypoint runs under it), `-e` for each key, `HOME=/home/agent`, `--user <host uid>:<gid>`, workdir `/home/agent/workspace`.
  - `--rm`, and no labels.
- **Cleanup:** closing the container's stdin on close, so PID 1 exits and `--rm` removes it (`docker stop` and `rm` if that takes over 10 s); `docker rm -f` on SIGINT/SIGTERM. A SIGKILLed host closes the pipe too, so the container goes with it.
- **Proof:**
  - The run's result, per its entry point.
  - Ledger (c) shows no container and (e) shows only declared keys.
  - The harness prints `[verify] observed docker:sandcastle-… env ok` while the run is live.
- **Ready when** `docker info` works.

## podman (`…/sandboxes/podman`, bind-mount)

- **Entry:** `podman({ …docker's options, userns? })` (`src/sandboxes/podman.ts:145`).
- **What it creates:**
  - A container `sandcastle-<uuid>`, started with `--userns=keep-id:uid=N,gid=N`, attached (`run -i --rm`), with Sandcastle's `sh` as PID 1, which exits when the host process's stdin pipe closes.
  - The uid defaults to 1000, not the host's.
- **Cleanup:** as docker; `podman rm -f` on signals, and on close if the stdin close takes over 10 s.
- **Proof:** as docker. The harness observes podman containers too.
- **Ready when** `podman info` works. Init builds a `Containerfile` with no UID args.

## vercel (`…/sandboxes/vercel`, isolated)

- **Entry:** `vercel({ token?, projectId?, teamId?, env?, … })` (`src/sandboxes/vercel.ts`). Every `Sandbox.create()` param of the installed `@vercel/sandbox` passes through (`src/sandboxes/vercelOptions.ts`), except `env` and the auth params, which `vercel()` sets.
- **Peer dependency:** `@vercel/sandbox` (2.x to 5.x), which a world lacks. Add it as a user would: `npm run -s verify -- sh <run> npm install @vercel/sandbox`, then commit.
- **Auth:** `VERCEL_TOKEN` with `VERCEL_TEAM_ID` and `VERCEL_PROJECT_ID` (all three, read by Sandcastle; a token without the ids fails naming the missing one). With no token, the SDK reads `VERCEL_OIDC_TOKEN`. An OIDC token expires (about 12 hours), so a `doctor` "ready" can still fail at create; that failure is UNVERIFIABLE, naming the token.
- **Behaviour:**
  - With no `image` (or, before 5.x, `runtime`), the sandbox starts from Vercel's default image (`vercel/sandbox/universal`): user `ubuntu`, `HOME=/vercel`, and the `claude` CLI on the PATH. The named runtimes (`node24`, `node22`) ship no agent CLI, so install it in an `onSandboxReady` hook.
  - A stopped sandbox stays listed. To remove one you made, tag it (`tags: { purpose: "…" }`) and call the SDK's `sandbox.delete()` (5.x).
  - The repo lands at `/vercel/sandbox/workspace`, synced in and out as in [Kinds of sandbox](../../../../docs/guide/kinds-of-sandbox.md#isolated-sandbox-provider).
  - The default strategy is merge-to-head.
  - `close()` calls `sandbox.stop()`. Nothing stops it on SIGINT.
- **Proof:**
  - The commits are on the host branch, per the strategy.
  - No `.sandcastle/patches/` remain.
  - Ledger (c) and (e) can't see a remote sandbox and say so, so env and teardown claims need the SDK's own listing.

## daytona (`…/sandboxes/daytona`, isolated)

- **Entry:** `daytona({ apiKey?, apiUrl?, target?, create?, env? })` (`src/sandboxes/daytona.ts:80`).
- **Auth:** falls back to `DAYTONA_API_KEY` / `DAYTONA_API_URL` / `DAYTONA_TARGET`.
- **Peer dependency:** `@daytona/sdk`.
- **Behaviour:** `close()` deletes the sandbox. Sync works as vercel's.
- **Suspected:** the merged env is never passed to `create` (see the README's suspected list).
- **Proof:** as vercel.

## e2b (`…/sandboxes/e2b`, isolated)

- **Entry:** `e2b({ template?, timeoutMs?, apiKey?, env?, … })` (`src/sandboxes/e2b.ts`). Every `Sandbox.create()` option of the SDK passes through, except `envs` and `lifecycle`.
- **Peer dependency:** `e2b` (Node 22.19+), which a world lacks: `npm run -s verify -- sh <run> npm install e2b`, then commit.
- **Auth:** the `apiKey` option, else the SDK reads `E2B_API_KEY` from the world's env. Keep `E2B_API_KEY` out of the project's `.sandcastle/.env`, or it is forwarded into the sandbox.
- **Behaviour:**
  - E2B's default template (`base`) has git and Node but no agent CLI. Pass `template: "claude"` (or `"codex"`), which ships the CLI.
  - The repo lands at `$HOME/workspace` (`/home/user/workspace`), synced in and out as in [Kinds of sandbox](../../../../docs/guide/kinds-of-sandbox.md#isolated-sandbox-provider).
  - `exec` uses the SDK's native stdin and streams; `sudo: true` runs as root.
  - `close()` kills the sandbox, and so does setup failure inside `create()`. The sandbox is killed, never paused, when `timeoutMs` (default 30 min) runs out. Nothing kills it on SIGINT except that timeout.
  - `sandboxId` is the E2B sandbox id.
- **Plan:** the Hobby plan caps a sandbox at 1 hour and 20 at once. Keep each run well under that.
- **Proof:** as vercel. Teardown is checked with the SDK: `Sandbox.getInfo(id)` must fail with `SandboxNotFoundError`, and `Sandbox.list()` (running and paused) must not show the id. The listing is eventually consistent: a killed id can drop out and reappear for a second, so poll it for timing and let `getInfo` decide.

## modal (`…/sandboxes/modal`, isolated)

- **Entry:** `modal({ tokenId?, tokenSecret?, environment?, appName?, image?, timeoutMs?, create?, env? })` (`src/sandboxes/modal.ts`).
- **Peer dependency:** `modal`, which a world lacks. Add it as a user would: `npm run -s verify -- sh <run> npm install modal`, then commit.
- **Auth:** the SDK reads `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET` itself (then `~/.modal.toml`); `tokenId`/`tokenSecret` win. A spend-limit error at create ("billing cycle spend limit") is UNVERIFIABLE, naming the limit.
- **Behaviour:**
  - With no `image`, the sandbox is `node:24-bookworm` plus `npm install -g @anthropic-ai/claude-code`, built once per Modal workspace (the first create can take a minute or more; later ones about 30 s). Other agents need their CLI installed in an `onSandboxReady` hook, or an `image`.
  - Every command runs as **root**, whatever the image's `USER`: `sudo: true` is a no-op, and `modal()` puts `IS_SANDBOX=1` in its env so claudeCode's `--dangerously-skip-permissions` runs.
  - The repo lands at `/workspace`, synced in and out as in [Kinds of sandbox](../../../../docs/guide/kinds-of-sandbox.md#isolated-sandbox-provider).
  - The sandbox lives `timeoutMs` (default one hour). `close()` calls `terminate()`. Nothing stops it on SIGINT.
  - `sandboxId` is the Modal id (`sb-…`).
- **Proof:**
  - As vercel: commits on the host branch, no `.sandcastle/patches/`.
  - Teardown can't come from `sandboxes.list()`: sandboxes on Modal's V2 backend (this account's) don't appear there. Record every `sandboxId`, then `(await client.sandboxes.fromId(id)).poll()`: `null` means running, a number (137 after `terminate()`) means gone. `terminate()` returns before the sandbox exits, so poll a few seconds later.
  - `interactive()` isn't supported (no `interactiveExec`).

## sprites (`…/sandboxes/sprites`, isolated)

- **Entry:** `sprites({ token?, create?, env?, maxOutputTailChars? })` (`src/sandboxes/sprites.ts`). `create` passes the SDK's `createSprite()` options through (`config`, `labels`, `urlSettings`, `waitForCapacity`, `runtime`), except `environment`. `client.getSprite(sandboxId)` reads back the labels; the API doesn't echo `config`.
- **Peer dependency:** `@fly/sprites`, which a world lacks: `npm run -s verify -- sh <run> npm install @fly/sprites`, then commit. It asks for Node 24 or later; on Node 22 npm prints an `EBADENGINE` warning and it still works.
- **Auth:** `SPRITES_TOKEN`, then `SPRITE_TOKEN`; the `token` option wins. No token fails before anything is created, naming `SPRITES_TOKEN`.
- **Behaviour:**
  - The base image has user `sprite`, `HOME=/home/sprite`, `git`, Node 24 and `claude` on the PATH, and passwordless `sudo`.
  - The repo lands at `/home/sprite/workspace`. `sandboxId` is the Sprite's name (`sandcastle-<uuid>`).
  - Env goes with each `exec` (the SDK puts it on the exec WebSocket's URL); a Sprite's create-time `environment` doesn't reach commands.
  - **Sprites persist until deleted.** `close()` deletes the Sprite, and so does a failed setup. On SIGINT/SIGTERM, or an exit without `close()`, a detached child process deletes it after Sandcastle exits.
- **Proof:**
  - As vercel, for the commits and patches.
  - Teardown needs the Sprites listing, not the ledger: `client.listAllSprites("sandcastle-")` from `@fly/sprites` before and after, and the `sandboxId` gone from it. Give an interrupted run a few seconds: the delete runs after the process exits.

## cloudflare (`…/sandboxes/cloudflare`, isolated)

- **Entry:** `cloudflare({ url?, token?, instance?, inactivityTimeoutMs?, env?, maxOutputTailChars? })` (`src/sandboxes/cloudflare.ts`).
- **No peer dependency.** It talks HTTP to the Sandcastle bridge Worker (`cloudflare-bridge/`), which must already be deployed to the account. The bridge's `/health` returns its `protocol`; a mismatch fails create, asking for a redeploy.
- **Auth:** `CLOUDFLARE_SANDBOX_URL` and `CLOUDFLARE_SANDBOX_TOKEN` (the bridge's `SANDCASTLE_BRIDGE_TOKEN`); the `url` and `token` options win. Either missing fails before anything is created, naming it. `reap` also needs the account's `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, to list the bridge's sandboxes.
- **Behaviour:**
  - The bridge's image has user `agent` (uid 1000), `HOME=/home/agent`, `git`, Node 24, ripgrep and `claude`. No other agent CLI: install it in an `onSandboxReady` hook.
  - The repo lands at `/home/agent/workspace`. `sandboxId` is `sandcastle-<uuid>`, the bridge's Durable Object name. `sudo: true` runs as root.
  - Commands run detached in the Container. A dropped stream reconnects from the byte offset it reached, so no line repeats or goes missing.
  - `close()` destroys the Container, and so does a failed setup. On SIGINT/SIGTERM a detached child process sends the DELETE after Sandcastle exits. Otherwise the Container stops `inactivityTimeoutMs` (default 10 min) after its last command ends.
  - The first sandbox after a bridge deploy pulls the image, which takes a minute or two.
- **Proof:**
  - As vercel, for the commits and patches.
  - Teardown needs `reap`, not the ledger: the `sandboxId` must not be listed as alive afterwards.

## noSandbox: never run

`noSandbox()` runs the agent on this host with the host's **whole** env (`src/sandboxes/no-sandbox.ts:51`). That is unsafe here, and no sandbox seam exists to test. Its claims are proved by vitest tests beside `src/sandboxes/no-sandbox.ts` and reported as `VERIFIED (unit test)` or `FAILED (unit test)`, naming the test. `interactive()` and `wt.interactive()` default to it, so always pass a sandbox.
