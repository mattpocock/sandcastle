---
"@ai-hero/sandcastle": minor
---

`sandcastle init` no longer assumes every project uses npm. It writes the sandbox install hook only when the project has a `package.json`, with the package manager it detects (`pnpm install`, `yarn install`, `bun install` or `npm install`). The prompts' verify step runs the project's `typecheck` and `test` scripts only when `package.json` has them, and only the ones it has, with the same package manager. Without a `package.json`, init writes no install hook and no verify step, so a non-Node project no longer fails on a missing `package.json`.

Init now ends by printing a short prompt to paste into your own coding agent, which fits the generated files (install, verify commands, Dockerfile and hooks) to your project.
