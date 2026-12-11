---
"@ai-hero/sandcastle": minor
---

Add `vibe()`, an agent provider for Mistral Vibe, and `sandcastle init --agent vibe`. It runs `vibe -p --output streaming` with the prompt on stdin, logs in with `MISTRAL_API_KEY`, and supports session resume but not session fork. Vibe streams no token counts per model call, so its iterations have no `usage` or `contextWindow`.
