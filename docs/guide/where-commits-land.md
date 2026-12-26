# Where commits land

The agent commits its work while you're away. [Kinds of sandbox](./kinds-of-sandbox.md) covers how those commits reach your repo. This page covers which branch they land on.

## Branch strategy

You start a run and keep working in the same repo. By default, the agent's commits land on the branch you have checked out. Sometimes you want its work on a branch of its own instead, ready to review or to open a pull request from.

A branch strategy is the answer. It decides where the agent's commits land. Pass it to [`run()`](./run.md#run) as `branchStrategy`:

| Strategy      | `branchStrategy`                       | Where the commits land                                                       |
| ------------- | -------------------------------------- | ---------------------------------------------------------------------------- |
| Head          | `{ type: "head" }`                     | On your current branch. The agent writes straight to your working directory. |
| Merge-to-head | `{ type: "merge-to-head" }`            | On a temporary branch, which Sandcastle merges into your current branch.     |
| Branch        | `{ type: "branch", branch: "<name>" }` | On the branch you name.                                                      |

Here the agent's commits land on `agent/fix-42`, and your current branch doesn't change:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  branchStrategy: { type: "branch", branch: "agent/fix-42" },
  promptFile: "./.sandcastle/prompt.md",
});
```

Leave `branchStrategy` out, and the sandbox provider's kind picks it. Not every kind accepts every strategy:

| Kind                                                            | Head    | Merge-to-head | Branch   |
| --------------------------------------------------------------- | ------- | ------------- | -------- |
| [Bind-mount](./kinds-of-sandbox.md#bind-mount-sandbox-provider) | Default | Accepted      | Accepted |
| [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     | Refused | Default       | Accepted |
| [No-sandbox](./kinds-of-sandbox.md#no-sandbox-provider)         | Default | Accepted      | Accepted |

An isolated sandbox has its own filesystem, so the agent can't write to your working directory. Given head with an isolated sandbox provider, [`run()`](./run.md#run) rejects. The [reusable sandbox](./beyond-run.md#reusable-sandbox) takes head too, with the same limit.

Pick a strategy by what you do while the agent works:

- **Head** suits a run you watch. There is no extra branch and no merge.
- **Merge-to-head** suits a run you leave alone. If the run fails, your current branch is untouched.
- **Branch** suits work you review before it lands, such as a pull request.

Merge-to-head and branch each need a [worktree](#worktree), and each strategy picks the [source branch](#source-branch-and-target-branch). The next two headings cover both.

<details>
<summary>What happens when a merge-to-head run fails?</summary>

Sandcastle deletes the temporary branch, unless the agent left commits on it. Then it keeps the branch, and prints how to merge or discard it.

When the merge itself fails, on a conflict for example, Sandcastle aborts it. Your current branch is unchanged, and the temporary branch is kept.

</details>

<details>
<summary>What happens when two runs use the same branch?</summary>

A branch's worktree belongs to one run at a time. While a run has it, a second run on the same branch, from this process or another, fails at once with `Worktree is in use by process <PID>`, rather than share it. It doesn't wait. The first run gives the worktree back when it ends, or when you `close()` the [`createWorktree()`](./create-worktree.md#createworktree) or [`createSandbox()`](./create-sandbox.md#createsandbox) handle, whether the worktree is removed or kept. A process that dies holding a worktree doesn't keep it: the next run on that branch takes it. Sandcastle holds the worktree with a lock file in [`.sandcastle/locks/`](./config-directory.md#sandcastlelocks).

Once the first run has given it back, the second run checks out the existing branch as it is. If the first run left its worktree on disk, the second run reuses that worktree. A reused worktree with no uncommitted changes is first fast-forwarded from `origin`, when the branch is strictly behind. A failed fetch, or a branch that has diverged, leaves the branch as it is.

A new branch starts from `HEAD`. The `baseBranch` option of [`NamedBranchStrategy`](./branch-strategy-types.md#namedbranchstrategy) starts it from another ref. Sandcastle doesn't fetch that ref first.

The worktree's folder is the branch name with each `/` replaced by `-`. So `feature/x` and `feature-x` share a folder. While one branch holds it, a run on the other is refused.

</details>

## Worktree

Merge-to-head and branch put the commits on a branch you don't have checked out. Git checks out one branch per working directory. The agent can't commit to another branch in yours without switching it under you.

A worktree is the answer. It is a second git working directory, on the host, with its own branch checked out. Sandcastle creates one in [`.sandcastle/worktrees/`](./config-directory.md#sandcastleworktrees) for merge-to-head and branch. Head uses no worktree. Each kind of sandbox uses the worktree in its own way:

- A [bind-mount sandbox provider](./kinds-of-sandbox.md#bind-mount-sandbox-provider) mounts the worktree in place of your repo.
- An [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider) copies the repo in from the worktree, and copies the agent's commits back into it.
- A [no-sandbox provider](./kinds-of-sandbox.md#no-sandbox-provider) runs the agent in the worktree.

A worktree holds only what git tracks. Git-ignored files, such as `.env` or `node_modules`, aren't in it. The `copyToWorktree` option of [`RunOptions`](./run.md#runoptions) copies host paths into the worktree before the sandbox starts. Head has no worktree, so [`run()`](./run.md#run) rejects `copyToWorktree` under head:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const result = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  branchStrategy: { type: "merge-to-head" },
  copyToWorktree: [".env", "node_modules"],
  promptFile: "./.sandcastle/prompt.md",
});

console.log(result.preservedWorktreePath); // undefined, unless changes were left uncommitted
```

Your own checkout stays on its branch throughout. When the run ends, Sandcastle removes the worktree. A worktree with uncommitted changes stays on disk instead, and so does one git can't check for changes or can't remove. After a successful run, its path is in the result's `preservedWorktreePath`. An aborted run keeps its worktree too, with or without changes.

<details>
<summary>How do I reclaim preserved worktrees in a process that runs unattended?</summary>

Remove each one from your own code. Sandcastle never removes a worktree it kept, so a long-running process collects one per run that leaves uncommitted changes. In log-to-file mode, the [run log](./run-logs.md#run-log) records each kept worktree's path. Your code reads the path from the [`RunResult`](./run.md#runresult)'s `preservedWorktreePath`, or from the [`CloseResult`](./create-sandbox.md#closeresult) that `close()` resolves with. When it decides the changes aren't worth keeping, it removes the worktree with git. Here, a run that made no commits counts as not worth keeping:

```typescript
// #region imports
import { execFileSync } from "node:child_process";
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const result = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  branchStrategy: { type: "merge-to-head" },
  promptFile: "./.sandcastle/prompt.md",
});

const kept = result.preservedWorktreePath;
if (kept !== undefined && result.commits.length === 0) {
  execFileSync("git", ["worktree", "remove", "--force", kept]);
}
```

`--force` deletes the uncommitted changes for good.

</details>

<details>
<summary>What can the agent change in the repo's `.git`?</summary>

A bind-mount sandbox provider mounts the repo's `.git` too, so the agent can commit. This holds under every branch strategy, head included. The files that decide what git runs are mounted read-only:

- `.git/config`, `.git/config.worktree`, `.git/hooks` and `.git/info`;
- each worktree's `config.worktree` under `.git/worktrees`, which Sandcastle creates empty when it is missing;
- the worktree's `.git` file and its `commondir`;
- the `commondir` and `gitdir` of every other worktree under `.git/worktrees`;
- `.git/commondir`, which Sandcastle creates holding `./`, since git doesn't create it in the main repo. Sandcastle 0.14.2 to 0.15.0 wrote `.`, which libgit2 tools read against their working directory, so Sandcastle rewrites that as `./`.

So `git config` fails inside the sandbox, unless it uses `--global`. That includes `git config --worktree`.

Every bind-mount sandbox provider but a native one, such as [`docker()`](./sandboxes-docker.md#docker) or [`podman()`](./sandboxes-podman.md#podman), mounts the worktree at `/home/agent/workspace`, not at its path on the host, and mounts no other worktree. So inside the sandbox, each worktree's `gitdir` is a copy that names where git there finds it: the sandbox's own worktree at `/home/agent/workspace`, and every other one at a stand-in under `/.sandcastle-other-worktrees`, which still holds its branch. Git in the sandbox then takes no worktree for a deleted one, and a `git worktree prune` or `git worktree repair` there leaves every worktree's record on the host as it was.

`.git/worktrees` and the worktree's own directory in it are mounted onto themselves, so the agent can't rename or remove them. A custom bind-mount sandbox provider receives these mounts in [`BindMountCreateOptions`](./sandbox-provider-api.md#bindmountcreateoptions).

The git commands Sandcastle runs on the host ignore two things in the repo:

- its git hooks, in `.git/hooks` or defined in config (`hook.<name>.command`, git 2.54 and later);
- any repo config that names a program, such as fsmonitor, a filter, a diff or merge driver, or a credential helper. Config in a file the repo includes under a condition counts too.

They also never start git's automatic maintenance, which can run a program named in repo config, and never use a cookie file the repo names. Your own git commands still do both.

Your global and system git config still apply, and so do the hooks defined there.

These protections cover only the git commands Sandcastle runs. Review the agent's changes before you run a git command that reads repo config, such as `git status` or `git pull`, in a repo a sandbox has written to.

</details>

## Source branch and target branch

A merge-to-head run involves two branches: the temporary branch the agent commits to, and your branch that it merges into. Code that reads the result needs the branch the commits end up on.

The source branch is the branch the agent works on. The target branch is the branch you had checked out when you called [`run()`](./run.md#run). The branch strategy picks the source branch:

| Strategy      | Source branch                          |
| ------------- | -------------------------------------- |
| Head          | The target branch                      |
| Merge-to-head | A temporary branch under `sandcastle/` |
| Branch        | The branch you name                    |

Merge-to-head merges the source branch into the target branch. The result's `branch` holds the branch the commits end up on: the branch you name under branch, and the target branch otherwise:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const result = await run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  branchStrategy: { type: "merge-to-head" },
  promptFile: "./.sandcastle/prompt.md",
});

console.log(`${result.commits.length} commits on ${result.branch}`);
```

[`RunResult`](./run.md#runresult) lists every field of the result. In a prompt, the [built-in prompt arguments](./prompts.md#built-in-prompt-arguments) name both branches.

[Hooks](./hooks.md) and the [reusable sandbox](./beyond-run.md#reusable-sandbox) build on this page.
