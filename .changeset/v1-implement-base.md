---
"@ai-hero/sandcastle": minor
---

v1 (`@ai-hero/sandcastle/v1/tasks`): `implement.start` takes `base?: string`. With a new branch, the prompt tells the agent to create it from `base`'s tip on `origin` (`git fetch origin <base>`, then `git switch --create <branch> FETCH_HEAD`) and to open its PR against `base` (`gh pr create --base <base>`); if `base` isn't on the remote, the agent stops `blocked`. Without `base`, the branch starts from the commit checked out in `workingDirectory` and the PR targets the default branch. `base` is for a new branch only: with `branch`, the existing branch's PR keeps its base. A `base` or `branch` git would read as an option rejects before anything runs.
