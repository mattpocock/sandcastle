# Run Sandcastle on Cloudflare Sandboxes

By the end of this page, your agent runs in a [Cloudflare Sandbox](https://developers.cloudflare.com/sandbox/), a Container on Cloudflare's network, and its commits land in your repo. [`cloudflare()`](./sandboxes-cloudflare.md#cloudflare) is the sandbox provider that runs it there, through the Sandcastle bridge: a Worker you deploy once to your own Cloudflare account.

## What you need

- A repo set up by the [Quick start](./quick-start.md), with a main file and the agent's login in `.sandcastle/.env`.
- [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider): how your repo gets into the sandbox, and how the commits get out.
- A Cloudflare account on the [Workers Paid plan](https://developers.cloudflare.com/workers/platform/pricing/). Containers aren't on the free plan.
- Docker running on the machine you deploy from. `wrangler deploy` builds the bridge's image there.

## 1. Copy the bridge

The bridge lives in the `cloudflare-bridge/` folder of the Sandcastle repo. It isn't part of the npm package. Copy it into a folder of its own, and install its dependencies:

```bash
npx degit mattpocock/sandcastle/cloudflare-bridge sandcastle-bridge
cd sandcastle-bridge
npm install
```

Deploy the bridge from the same Sandcastle version as the `@ai-hero/sandcastle` you install. [`cloudflare()`](./sandboxes-cloudflare.md#cloudflare) rejects a bridge that speaks another protocol.

## 2. Log wrangler in to your account

Run `npx wrangler login`, or set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in your shell.

An API token must be an account-owned token, made under **Manage Account > Account API Tokens**, with these permissions:

- Workers Scripts: Edit
- Containers: Edit
- Cloudchamber: Edit
- Account Settings: Read

A user API token gets a 403 when wrangler pushes the image to Cloudflare's registry.

## 3. Deploy the bridge with its token

The bridge only answers requests that carry its bearer token. Make one, and deploy with it as the `SANDCASTLE_BRIDGE_TOKEN` secret:

```bash
export CLOUDFLARE_SANDBOX_TOKEN=$(openssl rand -hex 32)
printf 'SANDCASTLE_BRIDGE_TOKEN=%s\n' "$CLOUDFLARE_SANDBOX_TOKEN" |
  npx wrangler deploy --secrets-file /dev/stdin
```

The first deploy has to pass the secret with `--secrets-file`. The bridge requires the secret, and `wrangler secret put` can't set one before the Worker exists. Reading it from stdin keeps it out of a file.

On Windows (PowerShell), `/dev/stdin` doesn't exist. Write the secret to a temporary file and delete it in `finally`:

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:CLOUDFLARE_SANDBOX_TOKEN = [System.BitConverter]::ToString($bytes).Replace("-", "").ToLowerInvariant()
$secrets = New-TemporaryFile
try {
  [System.IO.File]::WriteAllText($secrets.FullName, "SANDCASTLE_BRIDGE_TOKEN=$env:CLOUDFLARE_SANDBOX_TOKEN`n")
  npx wrangler deploy --secrets-file $secrets.FullName
} finally {
  Remove-Item -Force $secrets.FullName
}
```

The deploy builds the image with Docker and pushes it to Cloudflare's registry, because the bridge's Containers can't pull from Docker Hub. The first push takes a few minutes. The deploy prints the Worker's URL, such as `https://sandcastle-bridge.<subdomain>.workers.dev`. Check it answers:

```bash
curl https://sandcastle-bridge.<subdomain>.workers.dev/health
```

It answers `{"ok":true,"bridge":"sandcastle","protocol":1}`.

The bridge has no cap on how many sandboxes run at once. The [`inactivityTimeoutMs`](./sandboxes-cloudflare.md#cloudflareoptions) option bounds what a forgotten sandbox costs.

## 4. Set the bridge's URL and token

Set [`CLOUDFLARE_SANDBOX_URL`](./environment-variables.md#cloudflare-sandbox-url) to the Worker's URL, and [`CLOUDFLARE_SANDBOX_TOKEN`](./environment-variables.md#cloudflare-sandbox-token) to the token you deployed with, in your shell:

```bash
export CLOUDFLARE_SANDBOX_URL=https://sandcastle-bridge.<subdomain>.workers.dev
export CLOUDFLARE_SANDBOX_TOKEN=<token>
```

Keep them out of `.sandcastle/.env`. [Environment variables](./environment-variables.md) says why. To pass them in code instead, set the `url` and `token` options of [`CloudflareOptions`](./sandboxes-cloudflare.md#cloudflareoptions).

## 5. Use the bridge image's agent CLI

The bridge's image is Debian with git, Node 24, ripgrep and the `claude` CLI. [`claudeCode()`](./agent-provider-api.md#claudecode) needs no setup. In your main file, pass [`cloudflare()`](./sandboxes-cloudflare.md#cloudflare) as the `sandbox` option:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { cloudflare } from "@ai-hero/sandcastle/sandboxes/cloudflare";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: cloudflare(),
  promptFile: "./.sandcastle/prompt.md",
});
```

`claude` is the only agent CLI in the image. For another agent, install its CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), or add it to the bridge's `Dockerfile` and deploy again.

## 6. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

The first sandbox after a deploy takes a minute or two to start, while Cloudflare pulls the image. Later ones start in seconds.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { cloudflare } from "@ai-hero/sandcastle/sandboxes/cloudflare";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: cloudflare(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent on Cloudflare Sandboxes:

- [Claude Code](./guide-claude-code-cloudflare.md)
- [Codex](./guide-codex-cloudflare.md)
- [GitHub Copilot CLI](./guide-copilot-cloudflare.md)
- [Cursor](./guide-cursor-cloudflare.md)
- [OpenCode](./guide-opencode-cloudflare.md)
- [Pi](./guide-pi-cloudflare.md)
- [Mistral Vibe](./guide-vibe-cloudflare.md)
