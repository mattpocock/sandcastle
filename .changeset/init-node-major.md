---
"@ai-hero/sandcastle": patch
---

`sandcastle init` now writes a Dockerfile or Containerfile on your project's Node major, read from `package.json`'s `engines.node`, `.nvmrc` or `.node-version` (`"24.x"` gives `FROM node:24-bookworm`). A version that names no single major, such as `>=20`, `lts/*` or `node`, keeps the default, `node:22-bookworm`.
