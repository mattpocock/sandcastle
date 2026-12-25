# Branch strategies

Pass `branchStrategy` to `run()`. Here the [agent](./glossary.md#agent)'s commits land on `agent/fix-42`, in a [worktree](./glossary.md#worktree) under `.sandcastle/worktrees/`:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

const result = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  branchStrategy: { type: "branch", branch: "agent/fix-42" },
  prompt: "Fix issue #42 in this repo.",
});

console.log(result.commits); // array of { sha } for commits created
```

## How it works

Sandcastle uses a **[branch strategy](./glossary.md#branch-strategy)**, chosen when you call `run()`, to control how the agent's changes relate to branches. There are three strategies:

- **Head** (`{ type: "head" }`) — The agent writes directly to the [host](./glossary.md#host) working directory. No worktree, no branch indirection. This is the default for bind-mount providers like `docker()`.
- **Merge-to-head** (`{ type: "merge-to-head" }`) — Sandcastle creates a temporary branch in a git worktree. The agent works on the temp branch, and changes are merged back to HEAD when done. The temp branch is cleaned up after merge. If the run fails, the temp branch is deleted too, unless the agent left commits on it: then it is kept, and Sandcastle prints how to merge or discard it. If the merge itself fails (for example on a conflict), Sandcastle aborts it so HEAD is unchanged and keeps the temp branch.
- **Branch** (`{ type: "branch", branch: "foo" }`) — Commits land on an explicitly named branch in a git worktree. Re-running with the same branch reuses the existing worktree and fast-forwards it from `origin` when safe. The worktree folder is the branch name with `/` replaced by `-`, so two branches that differ only there (`feature/x` and `feature-x`) would share a folder: while one has it, a run on the other is refused. A branch's worktree belongs to one run at a time: while a run, or an open `createWorktree()` or `createSandbox()` handle, holds it, a second run on that branch, from this process or another, fails at once with `Worktree is in use by process <PID>`. The first gives it back when it ends or is closed, whether the worktree is removed or kept, and a process that died holding it doesn't keep it. The hold is a lock file in `.sandcastle/locks/`.

For bind-mount providers (like Docker), the worktree directory is bind-mounted into the container — the agent writes directly to the host filesystem through the mount, so no sync is needed.

The repo's `.git` is mounted too, so the agent can commit. The files that decide what git runs are mounted read-only: `.git/config`, `.git/config.worktree`, `.git/hooks`, `.git/info`, each worktree's `config.worktree` under `.git/worktrees`, the worktree's `.git` file and its `commondir`. Sandcastle creates a missing `config.worktree` empty so it can be mounted. The dirs that hold them inside the writable `.git` (`.git/worktrees` and the worktree's own dir there) are mounted onto themselves, so they can't be renamed or removed from inside the [sandbox](./glossary.md#sandbox). So `git config` without `--global` (`--worktree` included) fails inside the sandbox. The git commands Sandcastle itself runs on the host ignore the repository's hooks, both in `.git/hooks` and defined in config (`hook.<name>.command`, git 2.54 and later), and any repository config that names a program (fsmonitor, filter, diff and merge drivers, credential helpers, and so on), including config in a file the repository includes under a condition; your global and system git config, and the hooks defined there, still apply. A custom bind-mount provider must honour `readonly` on the mounts it is given, and mount parents before children.

These protections cover the git commands Sandcastle runs. Git commands you run later in your own repo are outside Sandcastle's control: review the agent's changes before you run git commands that read repo config (`git status`, `git pull`, and so on) in a repo a sandbox has written to.

The `commondir` and `gitdir` of every other worktree under `.git/worktrees` are mounted read-only too, and so is `.git/commondir`. Git doesn't create that last one in the main repo, so Sandcastle creates it holding `./`, which git reads as the `.git` dir itself. One that holds just `.`, as earlier versions of Sandcastle wrote it, is rewritten as `./`, since libgit2 resolves `.` against its working directory instead.

A container sandbox, such as `docker()` or `podman()`, mounts the worktree at `/home/agent/workspace`, not at its path on the host, and mounts no other worktree. So inside it, each worktree's `gitdir` is a copy that names where git there finds it: the sandbox's own worktree at `/home/agent/workspace`, and every other one at a stand-in under `/.sandcastle-other-worktrees`, which still holds its branch. Git in the sandbox then takes no worktree for a deleted one, and a `git worktree prune` or `git worktree repair` there leaves every worktree's record on the host as it was. The native `bwrap()` and `seatbelt()` mount every path at its host path, so they need no copies.

From your point of view, you just configure `branchStrategy: { type: 'branch', branch: 'foo' }` on `run()`, and get a commit on branch `foo` once it's complete. All 100% local.

## Choosing a strategy

A branch strategy controls where the agent's commits land. Pass it to `run()` (or `createWorktree()`, which requires one); if you leave it out, the provider's kind picks the default:

| Strategy        | Behavior                                                                 | Bind-mount | Isolated  |
| --------------- | ------------------------------------------------------------------------ | ---------- | --------- |
| `head`          | Agent writes directly to the host working directory. No worktree created | Default    | N/A       |
| `merge-to-head` | Sandcastle creates a temp branch, merges back to HEAD when done          | Supported  | Default   |
| `branch`        | Commits land on an explicit named branch you provide                     | Supported  | Supported |

**When to use each:**

- **`head`** — fast [iteration](./glossary.md#iteration) during development. No branch indirection, no merge step. Only works with bind-mount providers since the agent needs direct host filesystem access.
- **`merge-to-head`** — safe default for automation. The agent works on a throwaway branch; if something goes wrong, HEAD is untouched. Use this for CI or unattended runs.
- **`branch`** — when you want commits on a specific branch (e.g. for a PR). Pass `{ type: "branch", branch: "agent/fix-42" }`.

Branch strategy is now configured on `run()`, not on the provider:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

// head — direct write, bind-mount only (default for bind-mount providers)
await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt: "…",
});
// merge-to-head — temp branch, merge back (default for isolated providers)
await run({
  agent: claudeCode("opus"),
  sandbox: tempDir(),
  prompt: "…",
});
// branch — explicit named branch
await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  branchStrategy: { type: "branch", branch: "agent/fix-42" },
  prompt: "…",
});
```

## `createWorktree()` — independent worktree lifecycle

Use `createWorktree()` when you need a worktree (git worktree) as an independent, first-class concept — separate from any sandbox. This is useful when you want to work in the worktree yourself (for example, by launching an agent CLI in `wt.worktreePath`) and then hand the same worktree to a sandboxed AFK agent.

Only `branch` and `merge-to-head` strategies are accepted; `head` is a compile-time type error since it means no worktree.

Pass `cwd` to target a repo other than `process.cwd()`. Relative paths resolve against `process.cwd()`; absolute paths pass through. A `CwdError` is thrown if the path does not exist or is not a directory.

```typescript
import { createWorktree } from "@ai-hero/sandcastle";

await using wt = await createWorktree({
  branchStrategy: { type: "branch", branch: "agent/fix-42" },
  copyToWorktree: ["node_modules"],
  cwd: "/path/to/other-repo", // optional — defaults to process.cwd()
});

console.log(wt.worktreePath); // host path to the worktree
console.log(wt.branch); // "agent/fix-42"

// Run an AFK agent in the worktree (sandbox is required)
const result = await wt.run({
  agent: claudeCode("opus"),
  sandbox: docker({ imageName: "sandcastle:myrepo" }),
  prompt: "Fix issue #42.",
  maxIterations: 3,
});
console.log(result.commits); // commits made during the run

// Create a long-lived sandbox from the worktree
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

await using sandbox = await wt.createSandbox({
  sandbox: docker(),
  hooks: { sandbox: { onSandboxReady: [{ command: "npm install" }] } },
});

// sandbox.close() tears down the container only — the worktree stays
await sandbox.close();

// wt.close() cleans up the worktree
```

`wt.close()` checks for uncommitted changes: if the worktree is clean, it's removed; if it's dirty, or git can't check it, it's preserved on disk. `await using` calls `close()` automatically. The worktree persists after `run()` and `createSandbox()` complete, so you can hand it to another agent or inspect it.

With `branchStrategy: { type: "merge-to-head" }`, each `wt.run()` merges the agent's commits back to the host's current branch before returning, and the worktree's branch is preserved across calls so subsequent ones can reuse the same handle. (This differs from top-level `run()`, where the temp branch is deleted after the merge.) `wt.close()` deletes it, unless it holds commits that are on no other branch (for example after a failed merge), in which case it is kept.

**Split ownership**: When a sandbox is created via `wt.createSandbox()`, `sandbox.close()` tears down the container only — the worktree remains. `wt.close()` is responsible for worktree cleanup. This differs from the top-level `createSandbox()`, where `sandbox.close()` owns both container and worktree.

### `CreateWorktreeOptions`

| Option           | Type                   | Default | Description                                                                                                                                                    |
| ---------------- | ---------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branchStrategy` | WorktreeBranchStrategy | —       | **Required.** `{ type: "branch", branch }` or `{ type: "merge-to-head" }`                                                                                      |
| `copyToWorktree` | string[]               | —       | Host-relative file paths to copy into the worktree at creation time                                                                                            |
| `timeouts`       | Timeouts               | —       | Override built-in lifecycle step timeouts (`worktreeCreationMs`, `copyToWorktreeMs`, `gitSetupMs`, `commitCollectionMs`, `mergeToHostMs`, `promptExpansionMs`) |

### `Worktree`

| Property / Method        | Type                                                          | Description                                         |
| ------------------------ | ------------------------------------------------------------- | --------------------------------------------------- |
| `branch`                 | string                                                        | The branch the worktree is on                       |
| `worktreePath`           | string                                                        | Host path to the worktree                           |
| `run(options)`           | `(options: WorktreeRunOptions) => Promise<WorktreeRunResult>` | Run an AFK agent in the worktree (sandbox required) |
| `createSandbox(options)` | `(options: WorktreeCreateSandboxOptions) => Promise<Sandbox>` | Create a long-lived sandbox backed by this worktree |
| `close()`                | `() => Promise<CloseResult>`                                  | Clean up the worktree (preserves if dirty)          |
| `[Symbol.asyncDispose]`  | `() => Promise<void>`                                         | Auto cleanup via `await using`                      |

### `WorktreeRunOptions`

| Option                     | Type                   | Default | Description                                                                                                                          |
| -------------------------- | ---------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `agent`                    | AgentProvider          | —       | **Required.** [Agent provider](./glossary.md#agent-provider)                                                                         |
| `sandbox`                  | SandboxProvider        | —       | **Required.** [Sandbox provider](./glossary.md#sandbox-provider) (AFK agents must be sandboxed)                                      |
| `prompt`                   | string                 | —       | [Prompt](./glossary.md#prompt) as a string (mutually exclusive with `promptFile`)                                                    |
| `promptFile`               | string                 | —       | Path to prompt file                                                                                                                  |
| `maxIterations`            | number                 | 1       | Maximum iterations to run                                                                                                            |
| `completionSignal`         | string \| string[]     | —       | Substring(s) to stop the iteration loop early                                                                                        |
| `idleTimeoutSeconds`       | number                 | 600     | Idle timeout in seconds                                                                                                              |
| `completionTimeoutSeconds` | number                 | 60      | Grace window after the agent signals it is done but its process hasn't exited                                                        |
| `name`                     | string                 | —       | Optional run name                                                                                                                    |
| `logging`                  | LoggingOption          | file    | Logging mode                                                                                                                         |
| `hooks`                    | SandboxHooks           | —       | Lifecycle hooks (`host.*`, `sandbox.*`)                                                                                              |
| `promptArgs`               | PromptArgs             | —       | Key-value map for `{{KEY}}` placeholder substitution                                                                                 |
| `env`                      | Record<string, string> | —       | Environment variables to inject into the sandbox                                                                                     |
| `resumeSession`            | string                 | —       | Resume a prior session by ID for agents that support resume. Incompatible with `maxIterations > 1`. Session file must exist on host. |
| `signal`                   | AbortSignal            | —       | Cancel the run when aborted. Kills the in-flight agent subprocess; the worktree is preserved on disk. Rejects with `signal.reason`.  |

### `WorktreeRunResult`

| Property           | Type                | Description                                            |
| ------------------ | ------------------- | ------------------------------------------------------ |
| `iterations`       | `IterationResult[]` | Per-iteration results (use `.length` for the count)    |
| `completionSignal` | string              | The string that ended the loop early, or undefined     |
| `stdout`           | string              | Combined stdout output from all agent iterations       |
| `commits`          | { sha: string }[]   | List of commits made by the agent during the run       |
| `branch`           | string              | The branch name the agent worked on                    |
| `logFilePath`      | string              | Path to the log file, if logging was drained to a file |

### `WorktreeCreateSandboxOptions`

| Option           | Type            | Default | Description                                                                                                                                                    |
| ---------------- | --------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sandbox`        | SandboxProvider | —       | **Required.** Sandbox provider (e.g. `docker()`)                                                                                                               |
| `hooks`          | SandboxHooks    | —       | Lifecycle hooks (`host.*`, `sandbox.*`)                                                                                                                        |
| `copyToWorktree` | string[]        | —       | Host-relative file paths to copy into the worktree at creation time                                                                                            |
| `timeouts`       | Timeouts        | —       | Override built-in lifecycle step timeouts (`worktreeCreationMs`, `copyToWorktreeMs`, `gitSetupMs`, `commitCollectionMs`, `mergeToHostMs`, `promptExpansionMs`) |

## Reclaiming preserved worktrees unattended

Sandcastle never removes a worktree it kept for its uncommitted changes, so a long-running process collects one per run that leaves some. When `run()` logs to a file ([Run logs](./run-logs.md)), the log records each kept worktree's path. Your code reads the path from `preservedWorktreePath` on the [`RunResult`](./run.md#runresult), or on the [`CloseResult`](./run.md#closeresult) that `close()` resolves with. When it decides the changes aren't worth keeping, it removes the worktree with git. Here, a run that made no commits counts as not worth keeping:

```typescript
import { execFileSync } from "node:child_process";
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

const result = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  branchStrategy: { type: "merge-to-head" },
  promptFile: ".sandcastle/prompt.md",
});

const kept = result.preservedWorktreePath;
if (kept !== undefined && result.commits.length === 0) {
  execFileSync("git", ["worktree", "remove", "--force", kept]);
}
```

`--force` deletes the uncommitted changes for good.

## Source and target branches

The [source branch](./glossary.md#source-branch) is the branch the agent works on, and the strategy picks it: your current branch under head, a temporary branch under merge-to-head, or the one you name under branch. The [target branch](./glossary.md#target-branch) is the branch you had checked out when you called `run()`, the one merge-to-head merges back into.

A prompt read from a file can use both, as `{{SOURCE_BRANCH}}` and `{{TARGET_BRANCH}}`, without you passing them: see [Built-in prompt arguments](./prompts.md#built-in-prompt-arguments).

## Related terms

- [Sandbox providers](./sandbox-providers.md): bind-mount and isolated providers, and each one's default strategy
- [Prompts](./prompts.md#built-in-prompt-arguments): `{{SOURCE_BRANCH}}` and `{{TARGET_BRANCH}}`
- [Agent sessions](./agent-sessions.md#session-fork): why concurrent forks need a distinct `branch` each
- [Hooks](./hooks.md): `host.onWorktreeReady`, which runs in the worktree
- [`run()` reference](./run.md#runoptions): `branchStrategy`, `copyToWorktree` and `timeouts`
