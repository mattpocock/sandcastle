# Run Sandcastle with Bubblewrap on Linux

By the end of this page, your agent runs under [`bwrap()`](./sandboxes-bwrap.md#bwrap), the [native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) for Linux. It uses Bubblewrap, a process sandbox for Linux. On Windows, it runs inside WSL2.

This page assumes you know:

- [The pieces of a run](./pieces-of-a-run.md): the agent provider, the sandbox provider and the prompt.
- [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider): what the agent can read, write and reach.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): where the agent's login goes.

## 1. On Windows, start in WSL2

On Windows, run Sandcastle inside [WSL2](https://learn.microsoft.com/windows/wsl/install), and run every step below there. Keep your repo on the Linux filesystem, such as `~/code/my-repo`, not under `/mnt/c`.

## 2. Install Bubblewrap

Install Bubblewrap with your distro's package manager:

```bash
sudo apt install bubblewrap      # Debian, Ubuntu
sudo dnf install bubblewrap      # Fedora
sudo pacman -S bubblewrap        # Arch
sudo apk add bubblewrap          # Alpine
sudo zypper install bubblewrap   # openSUSE
```

Bubblewrap must be on `PATH`. When it isn't, [`bwrap()`](./sandboxes-bwrap.md#bwrap) throws [`NativeSandboxUnavailableError`](./errors.md#nativesandboxunavailableerror). Its `fixCommand` holds your distro's install command, when Sandcastle knows your distro.

## 3. Allow user namespaces on Ubuntu 24.04 and later

Bubblewrap needs unprivileged user namespaces. Ubuntu 24.04 and later block them with AppArmor. [`NativeSandboxUnavailableError`](./errors.md#nativesandboxunavailableerror) says so. Its `fixCommand` gives Bubblewrap an AppArmor profile that allows them:

```bash
printf 'abi <abi/4.0>,\ninclude <tunables/global>\nprofile bwrap %s flags=(unconfined) {\n  userns,\n}\n' "$(command -v bwrap)" \
  | sudo tee /etc/apparmor.d/bwrap >/dev/null && sudo apparmor_parser -r /etc/apparmor.d/bwrap
```

A blunter fix allows user namespaces for every program:

```bash
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
```

## 4. Mount any extra paths

The agent sees only the paths [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) lists. To show it another host path, such as a cache, pass it in `mounts`. Each mount appears at its own host path:

```typescript
// #region imports
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

const cache = "/home/me/.cache/my-tool";

const sandbox = bwrap({
  mounts: [{ hostPath: cache, sandboxPath: cache, readonly: true }],
});
```

[`BwrapOptions`](./sandboxes-bwrap.md#bwrapoptions) lists every option.

## 5. Run the agent

Put the agent's login in [`.sandcastle/.env`](./pieces-of-a-run.md#agent-logins-and-env), then pass [`bwrap()`](./sandboxes-bwrap.md#bwrap) as the `sandbox` option of [`run()`](./run.md#run):

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## The complete main file

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

const cache = "/home/me/.cache/my-tool";

await run({
  agent: claudeCode("opus"),
  sandbox: bwrap({
    mounts: [{ hostPath: cache, sandboxPath: cache, readonly: true }],
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent with Bubblewrap on Linux:

- [Claude Code](./guide-claude-code-bwrap.md)
- [Codex](./guide-codex-bwrap.md)
- [GitHub Copilot CLI](./guide-copilot-bwrap.md)
- [Cursor](./guide-cursor-bwrap.md)
- [OpenCode](./guide-opencode-bwrap.md)
- [Pi](./guide-pi-bwrap.md)
- [Mistral Vibe](./guide-vibe-bwrap.md)
