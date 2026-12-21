---
"@ai-hero/sandcastle": patch
---

When an agent exits with a non-zero code, the `AgentError` message now starts with the error the agent itself reported, followed by its stderr. Before, any stderr replaced that error, so a harmless warning hid the cause: Claude Code's "Ignoring 1 permissions.allow entry … this workspace has not been trusted" was shown in place of "Not logged in · Please run /login".
