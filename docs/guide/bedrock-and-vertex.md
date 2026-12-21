# Use Claude through Bedrock or Vertex

By the end of this page, Claude Code in your sandbox calls Claude through Amazon Bedrock or Google Cloud's Vertex AI (now named Agent Platform), not through Anthropic's API. [`claudeCode()`](./agent-provider-api.md#claudecode) needs no change: Claude Code picks its backend from environment variables, and Sandcastle passes those into the sandbox.

The variables on this page are Claude Code's own. Its docs are their home: [Claude Code on Amazon Bedrock](https://code.claude.com/docs/en/amazon-bedrock) and [Claude Code on Google Cloud's Agent Platform](https://code.claude.com/docs/en/google-vertex-ai).

## What it assumes

- [Run Sandcastle with Claude Code](./guide-claude-code.md): a main file that runs [`claudeCode()`](./agent-provider-api.md#claudecode).
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): how `.sandcastle/.env` and the `env` options reach the sandbox.
- [Kinds of sandbox](./kinds-of-sandbox.md): which kind your sandbox provider is, for the Vertex credentials file.
- A cloud account with access to Claude models turned on. The Claude Code pages above list the steps and the permissions.

## 1. Pass a provider model id

[`claudeCode()`](./agent-provider-api.md#claudecode) passes its model to `claude --model`. An alias such as `opus` resolves to Claude Code's default model for the provider. To pin a model, pass the provider's model id. Bedrock takes an inference profile id, and Vertex takes a Vertex model id:

```typescript
// #region imports
import { claudeCode } from "@ai-hero/sandcastle";
// #endregion

const onBedrock = claudeCode("us.anthropic.claude-opus-4-8");
const onVertex = claudeCode("claude-opus-4-8");
```

## 2. Bedrock: set the variables

In [`.sandcastle/.env`](./config-directory.md#sandcastleenv), turn on Bedrock, name the region, and pass an AWS credential. This one uses a Bedrock API key:

```bash
CLAUDE_CODE_USE_BEDROCK=1
AWS_REGION=us-east-1
AWS_BEARER_TOKEN_BEDROCK=
```

The empty `AWS_BEARER_TOKEN_BEDROCK` takes its value from your shell. To use an access key instead, declare `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and, for temporary credentials, `AWS_SESSION_TOKEN`.

The sandbox hides your `~/.aws` directory, so `AWS_PROFILE` and SSO profiles don't work inside it. Export a profile's temporary credentials in your shell first:

```bash
eval "$(aws configure export-credentials --profile <your-profile> --format env)"
```

Set `AWS_REGION` even when your profile names a region. Claude Code reads the profile's region from `~/.aws`, which the sandbox hides.

## 3. Vertex: set the variables

In `.sandcastle/.env`, turn on Vertex, and name the region, the project and the credentials file:

```bash
CLAUDE_CODE_USE_VERTEX=1
CLOUD_ML_REGION=global
ANTHROPIC_VERTEX_PROJECT_ID=<your-project-id>
GOOGLE_APPLICATION_CREDENTIALS=/home/agent/.config/gcloud/sandcastle-key.json
```

`GOOGLE_APPLICATION_CREDENTIALS` is a path inside the sandbox. The file is a service account key, or the Application Default Credentials file that `gcloud auth application-default login` writes to `~/.config/gcloud/application_default_credentials.json`. The next step puts it at that path.

## 4. Vertex: put the credentials file in the sandbox

How the file gets in depends on the kind of sandbox.

With a [bind-mount sandbox provider](./kinds-of-sandbox.md#bind-mount-sandbox-provider), such as [`docker()`](./sandboxes-docker.md#docker), mount the file read-only. Each `mounts` entry is a [`MountConfig`](./option-types.md#mountconfig):

```typescript
// #region imports
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const sandbox = docker({
  mounts: [
    {
      hostPath: "~/.config/gcloud/sandcastle-key.json",
      sandboxPath: "/home/agent/.config/gcloud/sandcastle-key.json",
      readonly: true,
    },
  ],
});
```

With a [native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider), a mount's `sandboxPath` equals its `hostPath`. Mount the file the same way, and set `GOOGLE_APPLICATION_CREDENTIALS` to its host path.

With an [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider), such as [`e2b()`](./sandboxes-e2b.md#e2b), nothing mounts. Pass the file as a base64 variable, and write it out with a [sandbox hook](./hooks.md#sandbox-hooks). In your shell:

```bash
export GCP_KEY_BASE64="$(base64 < ~/.config/gcloud/sandcastle-key.json | tr -d '\n')"
```

Declare `GCP_KEY_BASE64=` in `.sandcastle/.env`, set `GOOGLE_APPLICATION_CREDENTIALS=/tmp/sandcastle-key.json`, and decode it before the agent starts:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: e2b({ template: "claude" }),
  promptFile: "./.sandcastle/prompt.md",
  hooks: {
    sandbox: {
      onSandboxReady: [
        {
          command:
            'printf %s "$GCP_KEY_BASE64" | base64 -d > /tmp/sandcastle-key.json',
        },
      ],
    },
  },
});
```

The agent can read every credential you pass in. Give it a key with only the permissions Claude Code needs, which its Bedrock and Vertex pages list.

## The complete main file

This one runs Claude Code on Vertex in Docker. For Bedrock, drop `mounts` and pass a Bedrock model id.

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker({
    mounts: [
      {
        hostPath: "~/.config/gcloud/sandcastle-key.json",
        sandboxPath: "/home/agent/.config/gcloud/sandcastle-key.json",
        readonly: true,
      },
    ],
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```
