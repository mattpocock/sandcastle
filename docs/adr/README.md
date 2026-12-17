# Architecture decision records

Sandcastle's decisions now live as issues in [mattpocock/sandcastle-decisions](https://github.com/mattpocock/sandcastle-decisions), labelled `decision` and `repo/sandcastle`. See [docs/agents/decisions.md](../agents/decisions.md) for how to read and record one.

The ADRs that used to live in this folder were imported there with the `adr` label, each titled with its number ("ADR 0003: …"). Their original files are at [`671afe88`](https://github.com/mattpocock/sandcastle/tree/671afe88fd971e3876df84f8b93337c4f006f0aa/docs/adr). There are two ADR 0005s and no ADR 0013.

| ADR file                                             | Issue                                                               | Title                                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `0001-per-step-timeouts.md`                          | [#1](https://github.com/mattpocock/sandcastle-decisions/issues/1)   | Per-step timeouts with dedicated error types                                            |
| `0002-cwd-option.md`                                 | [#2](https://github.com/mattpocock/sandcastle-decisions/issues/2)   | `cwd` option and `promptFile` path resolution                                           |
| `0003-reuse-worktree-by-default.md`                  | [#3](https://github.com/mattpocock/sandcastle-decisions/issues/3)   | Reuse existing worktree by default                                                      |
| `0004-abort-signal-on-run-and-interactive.md`        | [#4](https://github.com/mattpocock/sandcastle-decisions/issues/4)   | AbortSignal on run/interactive, not on factories                                        |
| `0005-remove-chown-uid-alignment.md`                 | [#5](https://github.com/mattpocock/sandcastle-decisions/issues/5)   | Remove runtime chown, align UIDs via namespace mapping and build-time convention        |
| `0005-usage-raw-tokens-no-percentage.md`             | [#6](https://github.com/mattpocock/sandcastle-decisions/issues/6)   | Usage exposes raw token counts, not context window percentage                           |
| `0006-git-worktree-mounts-on-windows.md`             | [#7](https://github.com/mattpocock/sandcastle-decisions/issues/7)   | Git worktree mounts on Windows hosts                                                    |
| `0007-worktree-locking.md`                           | [#8](https://github.com/mattpocock/sandcastle-decisions/issues/8)   | Worktree locking for concurrent access prevention                                       |
| `0008-inline-prompts-skip-processing.md`             | [#9](https://github.com/mattpocock/sandcastle-decisions/issues/9)   | Inline prompts pass through to the agent literally                                      |
| `0009-templates-no-shared-code.md`                   | [#10](https://github.com/mattpocock/sandcastle-decisions/issues/10) | Templates do not share code                                                             |
| `0010-structured-output.md`                          | [#11](https://github.com/mattpocock/sandcastle-decisions/issues/11) | Structured output is orthogonal to the completion signal                                |
| `0011-resume-is-one-iteration.md`                    | [#12](https://github.com/mattpocock/sandcastle-decisions/issues/12) | `.resume()` is exactly one iteration                                                    |
| `0012-agent-provider-owned-session-storage.md`       | [#13](https://github.com/mattpocock/sandcastle-decisions/issues/13) | Agent providers own their session storage end-to-end                                    |
| `0014-docker-uid-alignment-via-build-arg.md`         | [#14](https://github.com/mattpocock/sandcastle-decisions/issues/14) | Docker UID alignment via build-arg + pre-flight diagnostic                              |
| `0015-no-sandbox-in-run-and-create-sandbox.md`       | [#15](https://github.com/mattpocock/sandcastle-decisions/issues/15) | Allow `noSandbox()` in `run()` and `createSandbox()`                                    |
| `0016-resume-requires-filesystem-backed-sessions.md` | [#16](https://github.com/mattpocock/sandcastle-decisions/issues/16) | Resume support requires filesystem-backed session storage                               |
| `0017-sandbox-owned-sync-base-ref.md`                | [#17](https://github.com/mattpocock/sandcastle-decisions/issues/17) | Sync-out tracks its patch base in a sandbox-owned ref                                   |
| `0018-fork-is-session-only.md`                       | [#18](https://github.com/mattpocock/sandcastle-decisions/issues/18) | `.fork()` isolates the session only, not the branch or sandbox                          |
| `0019-completion-timeout-for-hanging-process.md`     | [#19](https://github.com/mattpocock/sandcastle-decisions/issues/19) | Completion timeout: force-complete a hanging process after the completion signal        |
| `0020-prompt-expansion-fails-fast.md`                | [#20](https://github.com/mattpocock/sandcastle-decisions/issues/20) | Prompt expansion fails fast, never retries or degrades                                  |
| `0021-resume-without-fork.md`                        | [#21](https://github.com/mattpocock/sandcastle-decisions/issues/21) | An agent provider may resume without forking                                            |
| `0022-opencode-resume-via-export-import.md`          | [#22](https://github.com/mattpocock/sandcastle-decisions/issues/22) | OpenCode resumes through `opencode export` / `opencode import`                          |
| `0023-context-window-is-the-last-model-call.md`      | [#23](https://github.com/mattpocock/sandcastle-decisions/issues/23) | The context window is the last model call's input, never a total                        |
| `0024-native-sandbox-providers.md`                   | [#24](https://github.com/mattpocock/sandcastle-decisions/issues/24) | Native sandbox providers: the host OS's own process sandbox, one provider per mechanism |
