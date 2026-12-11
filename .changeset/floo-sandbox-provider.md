---
"@ai-hero/sandcastle": minor
---

Add a Floo sandbox provider: `floo()` from `@ai-hero/sandcastle/sandboxes/floo` runs the agent in a Floo sandbox, an isolated sandbox whose files need no machine and which gets a micro-VM only while a command runs. The provider talks to Floo's sandbox API directly (the wire protocol the `floo-sandbox` Python SDK speaks), signed in with a Floo API key from the `apiKey` option or the `FLOO_KEY` environment variable, so it needs no extra package installed.
