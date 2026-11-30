# Branch strategies

Pass `branchStrategy` to `run()`. Here the agent's commits land on `agent/fix-42`, in a worktree under `.sandcastle/worktrees/`:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

const result = await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  branchStrategy: { type: "branch", branch: "agent/fix-42" },
  prompt: "Fix issue #42 in this repo.",
});

console.log(result.commits); // array of { sha } for commits created
```

## How it works

Sandcastle uses a **branch strategy**, chosen when you call `run()`, to control how the agent's changes relate to branches. There are three strategies:

- **Head** (`{ type: "head" }`) — The agent writes directly to the host working directory. No worktree, no branch indirection. This is the default for bind-mount sandbox providers like [`docker()`](./sandboxes-docker.md#docker).
- **Merge-to-head** (`{ type: "merge-to-head" }`) — Sandcastle creates a temporary branch in a git worktree. The agent works on the temp branch, and changes are merged back to HEAD when done. The temp branch is cleaned up after merge. If the run fails, the temp branch is deleted too, unless the agent left commits on it: then it is kept, and Sandcastle prints how to merge or discard it. If the merge itself fails (for example on a conflict), Sandcastle aborts it so HEAD is unchanged and keeps the temp branch.
- **Branch** (`{ type: "branch", branch: "foo" }`) — Commits land on an explicitly named branch in a git worktree. Re-running with the same branch reuses the existing worktree and fast-forwards it from `origin` when safe. The worktree folder is the branch name with `/` replaced by `-`, so two branches that differ only there (`feature/x` and `feature-x`) would share a folder: while one has it, a run on the other is refused.

For bind-mount providers (like Docker), the worktree directory is bind-mounted into the container — the agent writes directly to the host filesystem through the mount, so no sync is needed.

The repo's `.git` is mounted too, so the agent can commit. The files that decide what git runs are mounted read-only: `.git/config`, `.git/config.worktree`, `.git/hooks`, `.git/info`, each worktree's `config.worktree` under `.git/worktrees`, the worktree's `.git` file and its `commondir`. Sandcastle creates a missing `config.worktree` empty so it can be mounted. The dirs that hold them inside the writable `.git` (`.git/worktrees` and the worktree's own dir there) are mounted onto themselves, so they can't be renamed or removed from inside the sandbox. So `git config` without `--global` (`--worktree` included) fails inside the sandbox. The git commands Sandcastle itself runs on the host ignore the repository's hooks, both in `.git/hooks` and defined in config (`hook.<name>.command`, git 2.54 and later), and any repository config that names a program (fsmonitor, filter, diff and merge drivers, credential helpers, and so on), including config in a file the repository includes under a condition; your global and system git config, and the hooks defined there, still apply. A custom bind-mount provider receives these mounts in [`BindMountCreateOptions`](./sandbox-provider-api.md#bindmountcreateoptions).

These protections cover the git commands Sandcastle runs. Git commands you run later in your own repo are outside Sandcastle's control: review the agent's changes before you run git commands that read repo config (`git status`, `git pull`, and so on) in a repo a sandbox has written to.

The `commondir` and `gitdir` of every other worktree under `.git/worktrees` are mounted read-only too, and so is `.git/commondir`. Git doesn't create that last one in the main repo, so Sandcastle creates it holding `.`, which git reads as the `.git` dir itself.

From your point of view, you just configure `branchStrategy: { type: 'branch', branch: 'foo' }` on `run()`, and get a commit on branch `foo` once it's complete. All 100% local.

## Choosing a strategy

A branch strategy controls where the agent's commits land. Pass it to `run()` (or `createWorktree()`, which requires one); if you leave it out, the provider's kind picks the default:

| Strategy        | Behavior                                                                 | Bind-mount | Isolated  |
| --------------- | ------------------------------------------------------------------------ | ---------- | --------- |
| `head`          | Agent writes directly to the host working directory. No worktree created | Default    | N/A       |
| `merge-to-head` | Sandcastle creates a temp branch, merges back to HEAD when done          | Supported  | Default   |
| `branch`        | Commits land on an explicit named branch you provide                     | Supported  | Supported |

**When to use each:**

- **`head`** — fast iteration during development. No branch indirection, no merge step. Only works with bind-mount providers since the agent needs direct host filesystem access.
- **`merge-to-head`** — safe default for automation. The agent works on a throwaway branch; if something goes wrong, HEAD is untouched. Use this for CI or unattended runs.
- **`branch`** — when you want commits on a specific branch (e.g. for a PR). Pass `{ type: "branch", branch: "agent/fix-42" }`.

Branch strategy is now configured on `run()`, not on the provider:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

// head — direct write, bind-mount only (default for bind-mount providers)
await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  prompt: "…",
});
// merge-to-head — temp branch, merge back (default for isolated providers)
await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: tempDir(),
  prompt: "…",
});
// branch — explicit named branch
await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  branchStrategy: { type: "branch", branch: "agent/fix-42" },
  prompt: "…",
});
```

## `createSandbox()`: one sandbox for several runs

Each [`run()`](./run.md#run) starts a sandbox and tears it down. A workflow that runs one agent to implement and another to review pays for two sandboxes, and installs the dependencies twice.

[`createSandbox()`](./create-sandbox.md#createsandbox) creates a reusable sandbox: one sandbox on one branch, which stays up until you close it. Each [`sandbox.run()`](./create-sandbox.md#sandbox) runs an agent in it, and each run's commits land on the same branch. [`sandbox.exec()`](./create-sandbox.md#sandbox) runs a shell command in it, such as a test between two runs:

```ts
// #region imports
import { claudeCode, createSandbox } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await using sandbox = await createSandbox({
  branch: "agent/fix-42",
  sandbox: docker(),
  hooks: { sandbox: { onSandboxReady: [{ command: "npm install" }] } },
});

await sandbox.run({
  agent: claudeCode("claude-opus-4-8"),
  promptFile: ".sandcastle/implement.md",
  maxIterations: 5,
});

const tests = await sandbox.exec("npm test");
if (tests.exitCode !== 0) {
  throw new Error(`Tests failed:\n${tests.stdout}`);
}

await sandbox.run({
  agent: claudeCode("claude-sonnet-4-6"),
  prompt: "Review the changes and fix any issues.",
});
```

The [hooks](./hooks.md) run once, so the second run finds the dependencies already installed. `await using` closes the sandbox when the block exits.

## `createWorktree()` — independent worktree lifecycle

Closing a reusable sandbox removes its worktree. A workflow that hands one worktree to a series of sandboxes, or keeps it after the agents finish, needs a worktree that outlives each sandbox.

[`createWorktree()`](./create-worktree.md#createworktree) creates a worktree with no sandbox, which stays on disk until you close it.

```ts
// #region imports
import { claudeCode, createWorktree } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await using wt = await createWorktree({
  branchStrategy: { type: "branch", branch: "agent/fix-42" },
});

await wt.run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  prompt: "Fix issue #42.",
});

await using sandbox = await wt.createSandbox({ sandbox: docker() });
await sandbox.exec("npm test");
```

[`wt.run()`](./create-worktree.md#worktree) and [`wt.createSandbox()`](./create-worktree.md#worktree) each start a sandbox on the worktree. Closing that sandbox leaves the worktree. [`wt.close()`](./create-worktree.md#worktree) closes the worktree itself.

## Source and target branches

The source branch is the branch the agent works on, and the strategy picks it: your current branch under head, a temporary branch under merge-to-head, or the one you name under branch. The target branch is the branch you had checked out when you called `run()`, the one merge-to-head merges back into.

A prompt read from a file can use both, as `{{SOURCE_BRANCH}}` and `{{TARGET_BRANCH}}`, without you passing them: see [Built-in prompt arguments](./prompts.md#built-in-prompt-arguments).

## Related terms

- [Sandbox providers](./sandbox-providers.md): bind-mount and isolated providers, and each one's default strategy
- [Prompts](./prompts.md#built-in-prompt-arguments): `{{SOURCE_BRANCH}}` and `{{TARGET_BRANCH}}`
- [Agent sessions](./agent-sessions.md#session-fork): why concurrent forks need a distinct `branch` each
- [Hooks](./hooks.md): `host.onWorktreeReady`, which runs in the worktree
- [`RunOptions`](./run.md#runoptions): `branchStrategy`, `copyToWorktree` and `timeouts`
