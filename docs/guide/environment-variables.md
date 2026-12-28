# Environment variables

Sandcastle meets environment variables in two places:

- **In the sandbox.** The [agent providers'](./agent-providers.md) logins and the GitHub Issues variables (`GH_*`) go in [`.sandcastle/.env`](./config-directory.md#sandcastleenv), which passes them to the agent inside the sandbox. [`sandcastle init`](./cli.md#sandcastle-init) lists the ones your agent and issue tracker need in [`.sandcastle/.env.example`](./config-directory.md#sandcastleenvexample).
- **On the host.** The E2B, Daytona, Modal, Sprites, Vercel and Cloudflare sandbox providers read their own variables from your shell's environment, not from `.sandcastle/.env`. Don't put them in `.sandcastle/.env`, because the agent can read every key there.

## `ANTHROPIC_API_KEY`

```bash
ANTHROPIC_API_KEY=<key>
```

An Anthropic API key ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). Pi logs in with it, as [Run Sandcastle with Pi](./guide-pi.md) shows. Claude Code uses it in place of `CLAUDE_CODE_OAUTH_TOKEN`, as [Run Sandcastle with Claude Code](./guide-claude-code.md) shows. Init writes it commented out for Claude Code.

## `CLAUDE_CODE_OAUTH_TOKEN`

```bash
CLAUDE_CODE_OAUTH_TOKEN=<token>
```

The token Claude Code logs in with, so the agent uses your Claude subscription in place of an API key ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). Get one by running `claude setup-token` on your host. [Run Sandcastle with Claude Code](./guide-claude-code.md) sets it up.

## `CODEX_API_KEY`

```bash
CODEX_API_KEY=<key>
```

The OpenAI API key Codex logs in with, from platform.openai.com ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). [Run Sandcastle with Codex](./guide-codex.md) sets it up.

## `COPILOT_GITHUB_TOKEN`

```bash
COPILOT_GITHUB_TOKEN=<token>
```

The GitHub token the GitHub Copilot CLI logs in with ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md) sets it up. It needs the "Copilot Requests" permission: use a fine-grained token, or any token from `gh auth login`. The Copilot CLI reads it before [`GH_TOKEN`](#gh-token) and `GITHUB_TOKEN`, so it stays the agent's login when `GH_TOKEN` holds the issue tracker's token.

## `CURSOR_API_KEY`

```bash
CURSOR_API_KEY=<key>
```

The API key Cursor logs in with ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). [Run Sandcastle with Cursor](./guide-cursor.md) sets it up.

## `MISTRAL_API_KEY`

```bash
MISTRAL_API_KEY=<key>
```

The Mistral API key Mistral Vibe logs in with ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). [Run Sandcastle with Mistral Vibe](./guide-vibe.md) sets it up.

## `OPENCODE_API_KEY`

```bash
OPENCODE_API_KEY=<key>
```

The API key OpenCode logs in with ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)). [Run Sandcastle with OpenCode](./guide-opencode.md) sets it up.

## `GH_TOKEN`

```bash
GH_TOKEN=<token>
```

The GitHub token the agent's `gh` uses inside the sandbox, to read and manage issues ([Issue tracker](./loops-tasks-and-timeouts.md#issue-tracker)). A fine-grained token needs these repository permissions:

- Issues: read and write.
- Metadata: read.
- Contents and Pull requests: read and write, only if your prompts have the agent push branches or open pull requests.

## `GH_HOST`

```bash
GH_HOST=github.example.com
```

The hostname of your GitHub Enterprise Server, for the agent's `gh` ([Issue tracker](./loops-tasks-and-timeouts.md#issue-tracker)). Leave it empty for github.com.

## `GH_ENTERPRISE_TOKEN`

```bash
GH_ENTERPRISE_TOKEN=<token>
```

The token `gh` uses for a GitHub Enterprise Server, in place of [`GH_TOKEN`](#gh-token) ([Issue tracker](./loops-tasks-and-timeouts.md#issue-tracker)). Init writes it commented out.

## `E2B_API_KEY`

```bash
export E2B_API_KEY=<key>
```

The E2B API key `e2b()` creates sandboxes with, [read on the host](./kinds-of-sandbox.md#isolated-sandbox-provider) ([Run Sandcastle on E2B](./guide-e2b.md#2-set-your-api-key)). The `apiKey` option wins over it.

## `E2B_DOMAIN`

```bash
export E2B_DOMAIN=<domain>
```

The domain of the E2B-compatible API that `e2b()` calls, [read on the host](./kinds-of-sandbox.md#isolated-sandbox-provider) by the E2B SDK ([Run Sandcastle on E2B](./guide-e2b.md#2-set-your-api-key)). The `domain` option wins over it. Leave it unset for E2B's hosted service (`e2b.app`).

## `DAYTONA_API_KEY`

```bash
export DAYTONA_API_KEY=<key>
```

The API key `daytona()` creates sandboxes with, read on the host by the Daytona SDK ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Daytona](./guide-daytona.md)). The `apiKey` option wins over it.

## `DAYTONA_API_URL`

```bash
export DAYTONA_API_URL=<url>
```

The URL of the Daytona API that `daytona()` calls, read on the host ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Daytona](./guide-daytona.md)). The `apiUrl` option wins over it.

## `DAYTONA_TARGET`

```bash
export DAYTONA_TARGET=<target>
```

The Daytona target that `daytona()` creates sandboxes in, read on the host ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Daytona](./guide-daytona.md)). The `target` option wins over it.

## `MODAL_TOKEN_ID`

```bash
export MODAL_TOKEN_ID=<id>
```

The id of the Modal token `modal()` logs in with, [read on the host](./kinds-of-sandbox.md#isolated-sandbox-provider) by the Modal SDK. Get it from `modal token new` or the dashboard ([Run Sandcastle on Modal](./guide-modal.md#2-log-in-to-modal)). The `tokenId` option wins over it. Without either, the SDK reads `~/.modal.toml`.

## `MODAL_TOKEN_SECRET`

```bash
export MODAL_TOKEN_SECRET=<secret>
```

The secret of the Modal token `modal()` logs in with, [read on the host](./kinds-of-sandbox.md#isolated-sandbox-provider) ([Run Sandcastle on Modal](./guide-modal.md#2-log-in-to-modal)). The `tokenSecret` option wins over it. Without either, the SDK reads `~/.modal.toml`.

## `MODAL_ENVIRONMENT`

```bash
export MODAL_ENVIRONMENT=<environment>
```

The Modal environment that `modal()` creates sandboxes in, [read on the host](./kinds-of-sandbox.md#isolated-sandbox-provider). The `environment` option wins over it. Without either, sandboxes go in your profile's default environment.

## `SPRITES_TOKEN`

```bash
export SPRITES_TOKEN=<token>
```

The Sprites token `sprites()` creates Sprites with, read on the host ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Fly.io Sprites](./guide-sprites.md)). The `token` option wins over it. With neither, `sprites()` falls back to [`SPRITE_TOKEN`](#sprite-token), and throws if that is empty too.

## `SPRITE_TOKEN`

```bash
export SPRITE_TOKEN=<token>
```

The name the Sprites CLI gives the same token, read on the host ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Fly.io Sprites](./guide-sprites.md)). `sprites()` reads it only when the `token` option and [`SPRITES_TOKEN`](#sprites-token) are both empty.

## `VERCEL_TOKEN`

```bash
export VERCEL_TOKEN=<token>
```

The Vercel access token `vercel()` creates sandboxes with, read on the host ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Vercel Sandbox](./guide-vercel.md)). The `token` option wins over it. A token also needs a team id and a project id. When either is missing, `vercel()` throws, naming it.

## `VERCEL_TEAM_ID`

```bash
export VERCEL_TEAM_ID=<team id>
```

The team that `vercel()` creates sandboxes in, read on the host with [`VERCEL_TOKEN`](#vercel-token) ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Vercel Sandbox](./guide-vercel.md)). The `teamId` option wins over it.

## `VERCEL_PROJECT_ID`

```bash
export VERCEL_PROJECT_ID=<project id>
```

The project that `vercel()` creates sandboxes in, read on the host with [`VERCEL_TOKEN`](#vercel-token) ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Vercel Sandbox](./guide-vercel.md)). The `projectId` option wins over it.

## `VERCEL_OIDC_TOKEN`

```bash
export VERCEL_OIDC_TOKEN=<token>
```

The OIDC token `vercel()` logs in with when there is no access token, read on the host by the Vercel SDK ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Vercel Sandbox](./guide-vercel.md)).

## `CLOUDFLARE_SANDBOX_URL`

```bash
export CLOUDFLARE_SANDBOX_URL=https://sandcastle-bridge.<subdomain>.workers.dev
```

The URL of the Sandcastle bridge Worker that `cloudflare()` creates sandboxes through, read on the host ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Cloudflare Sandboxes](./guide-cloudflare.md#4-set-the-bridges-url-and-token)). The `url` option wins over it.

## `CLOUDFLARE_SANDBOX_TOKEN`

```bash
export CLOUDFLARE_SANDBOX_TOKEN=<token>
```

The bearer token `cloudflare()` sends the bridge, read on the host: the `SANDCASTLE_BRIDGE_TOKEN` secret the bridge was deployed with ([Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider); [Run Sandcastle on Cloudflare Sandboxes](./guide-cloudflare.md#3-deploy-the-bridge-with-its-token)). The `token` option wins over it.
