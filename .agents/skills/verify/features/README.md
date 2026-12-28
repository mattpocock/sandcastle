# Sandcastle feature map

What a user can do with Sandcastle, how to reach it inside a world, and the end state that proves it. Before you call a claim verified, find every entry here that reaches the same behaviour: a fix to sandbox cleanup that you proved through `close()` is still unproved through the kill time.

Every entry gives the **entry point** (what the user calls) and the **proof** (what you read back afterwards: a file, a commit, a branch, an exit code). Facts cite `src/` so you can recheck them when the code moves.

| Surface                                                                                               | File                         |
| ----------------------------------------------------------------------------------------------------- | ---------------------------- |
| `sandcastle init`: flags, the blank template, providers                                               | [init.md](init.md)           |
| Sandboxes: bwrap, seatbelt, docker, podman, vercel, daytona, modal, sprites (and why never noSandbox) | [sandboxes.md](sandboxes.md) |
| Agents: claudeCode, pi, codex, cursor, opencode, copilot                                              | [agents.md](agents.md)       |

## Driving the JS API in a world

The CLI has only `init` (`src/cli.ts`); everything else is the JS API: `createSandbox()`, `sandbox.exec()` and `sandbox.session()`. Write a short script in the world's project that imports from `@ai-hero/sandcastle` (the packed build is installed there), commit it as a user would, and run it with the `tsx` verb. A script outside the project can't resolve the package.

Ask the agent for one fixed artefact (one file holding one line, one commit), so the model's wording never decides the verdict.
