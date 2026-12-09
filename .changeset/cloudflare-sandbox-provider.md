---
"@ai-hero/sandcastle": minor
---

Add `cloudflare()`, an isolated sandbox provider that runs the agent in a Cloudflare Sandbox. It talks over HTTP to the Sandcastle bridge, a Worker you deploy once to your Cloudflare account from `cloudflare-bridge/`, so it needs no SDK. Commands run detached in the Container, and a dropped connection reconnects and streams the output from where it stopped. Set `CLOUDFLARE_SANDBOX_URL` and `CLOUDFLARE_SANDBOX_TOKEN`, or pass the `url` and `token` options.
