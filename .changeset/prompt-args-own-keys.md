---
"@ai-hero/sandcastle": patch
---

A `{{KEY}}` placeholder named after an `Object.prototype` key (`{{constructor}}`, `{{toString}}`, `{{hasOwnProperty}}`, `{{__proto__}}`) now counts as missing unless you pass it in `promptArgs`. Before, it was filled with the inherited value, so the agent got `function Object() { [native code] }` in its prompt and nothing complained. Now `run()` fails with "has no matching value in promptArgs", like any other missing key, and `interactive()` asks for it. Thanks to @0x2AI for the report.
