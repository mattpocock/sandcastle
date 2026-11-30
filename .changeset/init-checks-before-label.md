---
"@ai-hero/sandcastle": patch
---

`sandcastle init` now checks for an existing `.sandcastle/` before it asks anything or changes anything. Before, it created the "Sandcastle" GitHub label first, so a failed init still changed the repo on GitHub. The label is now created only after the scaffold is written.
