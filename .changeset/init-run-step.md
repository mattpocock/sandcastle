---
"@ai-hero/sandcastle": patch
---

`sandcastle init`'s next steps no longer tell a project without a `package.json` to add a `sandcastle` script to it. They say to start the agent with `npx tsx .sandcastle/main.mts` instead. With a `package.json`, they still add the script and run it with the detected package manager.
