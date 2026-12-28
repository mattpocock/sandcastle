---
"@ai-hero/sandcastle": minor
---

v1 (`@ai-hero/sandcastle/v1/tasks`): bundled tasks run side by side on one handle. `general`, `implement` and `review` take `name?: string`, which names the session and its key in the finish report; `outputs` takes the same name (`implement.outputs("implement-1")`, `general.outputs(output, "ask")`) and keeps the task's name when it's left out. Give each start its own `workingDirectory` too, a clone your setup made for it, so two agents never share a working tree. `start` rejects an empty name, or one already running or starting on the handle, before it runs anything in the sandbox.
