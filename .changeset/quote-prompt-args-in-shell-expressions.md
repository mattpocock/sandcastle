---
"@ai-hero/sandcastle": patch
---

Prompt arguments substituted inside a `` !`command` `` shell expression are now quoted for the shell, so a value with spaces, quotes, `$` or newlines reaches the command as exactly one argument instead of being split or breaking the command. Plain values (issue numbers, branch names, paths) and substitution outside shell expressions are unchanged. A shell expression whose whole command is a placeholder (`` !`{{COMMAND}}` ``) now runs the value as one quoted word; write the command in the prompt file instead.
