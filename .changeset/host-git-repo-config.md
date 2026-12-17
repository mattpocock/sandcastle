---
"@ai-hero/sandcastle": patch
---

Security: fixes a case where a sandboxed agent could cause Sandcastle to run a program, or read or write host files, named in the repository's config (every sandbox provider). Upgrade.
