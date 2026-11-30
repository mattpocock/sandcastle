# Sandbox providers

This page lists every sandbox provider Sandcastle ships. Some need setup beyond their kind, and their sections below cover it. [Kinds of sandbox](./kinds-of-sandbox.md) teaches what each kind is, and what it lets the agent reach.

| Provider   | Import path                                | Kind                                                            |
| ---------- | ------------------------------------------ | --------------------------------------------------------------- |
| Bubblewrap | `@ai-hero/sandcastle/sandboxes/bwrap`      | [Native](./kinds-of-sandbox.md#native-sandbox-provider)         |
| Seatbelt   | `@ai-hero/sandcastle/sandboxes/seatbelt`   | [Native](./kinds-of-sandbox.md#native-sandbox-provider)         |
| Docker     | `@ai-hero/sandcastle/sandboxes/docker`     | [Bind-mount](./kinds-of-sandbox.md#bind-mount-sandbox-provider) |
| Podman     | `@ai-hero/sandcastle/sandboxes/podman`     | [Bind-mount](./kinds-of-sandbox.md#bind-mount-sandbox-provider) |
| E2B        | `@ai-hero/sandcastle/sandboxes/e2b`        | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     |
| Modal      | `@ai-hero/sandcastle/sandboxes/modal`      | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     |
| Sprites    | `@ai-hero/sandcastle/sandboxes/sprites`    | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     |
| Vercel     | `@ai-hero/sandcastle/sandboxes/vercel`     | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     |
| Daytona    | `@ai-hero/sandcastle/sandboxes/daytona`    | [Isolated](./kinds-of-sandbox.md#isolated-sandbox-provider)     |
| No-sandbox | `@ai-hero/sandcastle/sandboxes/no-sandbox` | [No-sandbox](./kinds-of-sandbox.md#no-sandbox-provider)         |

## Bubblewrap: `bwrap()`

[`bwrap()`](./sandboxes-bwrap.md#bwrap) is the [native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) for Linux. It needs Bubblewrap installed and on `PATH`. When it's missing, the [`NativeSandboxUnavailableError`](./errors.md#nativesandboxunavailableerror) gives your distro's install command.

Ubuntu 24.04 and later block the unprivileged user namespaces Bubblewrap needs with AppArmor. The error says so, and its `fixCommand` gives Bubblewrap an AppArmor profile that allows them:

```bash
printf 'abi <abi/4.0>,\ninclude <tunables/global>\nprofile bwrap %s flags=(unconfined) {\n  userns,\n}\n' "$(command -v bwrap)" \
  | sudo tee /etc/apparmor.d/bwrap >/dev/null && sudo apparmor_parser -r /etc/apparmor.d/bwrap
```

Or, more bluntly, allow user namespaces for every program: `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`.

**On Windows.** Run Sandcastle inside [WSL2](https://learn.microsoft.com/windows/wsl/install) and use [`bwrap()`](./sandboxes-bwrap.md#bwrap), with your repo on the Linux filesystem (ext4, for example `~/code/my-repo`), not under `/mnt/c`. Inside the sandbox, `/mnt`, `/run/WSL` and `WSL_INTEROP` are hidden, so the agent can't run a Windows `.exe`.

## Seatbelt: `seatbelt()`

[`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) is the [native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) for macOS. It needs macOS 14 or later. It runs the system `/usr/bin/sandbox-exec`, so there is nothing to install. It can't start inside another Seatbelt sandbox, because macOS refuses to nest them.

- **Xcode tools.** [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) makes the active developer dir readable, so `/usr/bin/git` and the other Xcode shims work: `DEVELOPER_DIR` from the sandbox's env, else the one `xcode-select` points at, else what `xcode-select -p` prints. When that's inside an Xcode.app, the app's whole `Contents` dir is readable, since Xcode's shims run its `xcodebuild`.
- **Keychain.** Don't rely on [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) to keep the agent away from your macOS Keychain.
- **Env.** [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) sets `CLAUDE_CODE_TMPDIR` to the private temp dir, since Claude Code ignores `TMPDIR` and `/tmp` isn't writable. It sets `xcrun_db` to a file there, since the Xcode shims cache their lookups in your user temp dir instead.
- **Processes.** A process that leaves its process group (by calling `setsid` or `setpgid`) outlives the sandbox: see [Containment](./kinds-of-sandbox.md#containment).
- **Network.** [`seatbelt({ network: "none" })`](./sandboxes-seatbelt.md#seatbeltoptions) cuts off every IP connection, localhost included. Nothing can be cloned or installed, and the agent can't reach its own API, so use it only for an agent that needs neither.

**Mach services.** Some programs register a Mach service of their own when they start, and the sandbox refuses that by default. Headless Chromium (Playwright, Puppeteer, `chrome-headless-shell`) is one: it fails with `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.<pid>: Permission denied (1100)`. Allow its services with [`machServices`](./sandboxes-seatbelt.md#seatbeltoptions):

```typescript
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";

// Where your browsers are installed, such as Playwright's cache.
const browsers = "/Users/me/Library/Caches/ms-playwright";

const sandbox = seatbelt({
  machServices: {
    // Chromium registers its own services…
    register: ["org.chromium.*"],
    // …and its child processes look up the rendezvous one.
    lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"],
  },
  // The browser must be readable: in the repo, or mounted read-only.
  mounts: [{ hostPath: browsers, sandboxPath: browsers, readonly: true }],
});
```

Run the browser with `--no-sandbox`, because macOS refuses to nest Seatbelt sandboxes. This setup is tested with headless Chromium only, not with headed Chrome or other browsers.

## E2B: `e2b()`

[`e2b()`](./sandboxes-e2b.md#e2b) runs the agent in an [E2B](https://e2b.dev) sandbox, a Firecracker microVM. Install the SDK (`npm install e2b`; it needs Node 22.19 or later) and set [`E2B_API_KEY`](./environment-variables.md#e2b-api-key) in your shell, or pass the `apiKey` option.

E2B's default template has no agent CLI. Its prebuilt templates `"claude"` and `"codex"` ship one:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: e2b({ template: "claude" }),
  prompt: "...",
});
```

[`E2BOptions`](./sandboxes-e2b.md#e2boptions) lists the SDK options it takes, and the sandbox's timeout. The handle's `sandboxId` is the E2B sandbox id.

## Fly.io Sprites: `sprites()`

[`sprites()`](./sandboxes-sprites.md#sprites) runs each sandbox in a new [Fly.io Sprite](https://fly.io/sprites), a Linux microVM. Install the SDK alongside Sandcastle:

```bash
npm install @fly/sprites
```

- **Auth.** Set a Sprites token in [`SPRITES_TOKEN`](./environment-variables.md#sprites-token) in your shell. [`SpritesOptions`](./sandboxes-sprites.md#spritesoptions) lists the other ways to pass it.
- **Node 24.** `@fly/sprites` asks for Node 24 or later on the host.
- **Image.** Sprites have one base image, with `git`, Node and the `claude` CLI already installed. Install any other agent's CLI in an `onSandboxReady` hook.
- **Teardown.** A Sprite keeps running until it's deleted. [`sprites()`](./sandboxes-sprites.md#sprites) lists when Sandcastle deletes it.
- **`sandboxId`** is the Sprite's name, which the Sprites CLI and API take.

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: sprites({
    env: { MY_VAR: "value" }, // merged at launch, like docker()'s env
  }),
  prompt: "...",
});
```

## Modal: `modal()`

[`modal()`](./sandboxes-modal.md#modal) runs the agent in a [Modal](https://modal.com) sandbox. Install the SDK, an optional peer dependency, and give it a Modal token: [`MODAL_TOKEN_ID`](./environment-variables.md#modal-token-id) and [`MODAL_TOKEN_SECRET`](./environment-variables.md#modal-token-secret), from `modal token new` or the dashboard. [`ModalOptions`](./sandboxes-modal.md#modaloptions) lists the other ways to pass it.

```bash
npm install modal
```

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { modal } from "@ai-hero/sandcastle/sandboxes/modal";

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: modal(),
  prompt: "...",
});
```

- **Image.** Modal has no default image, so [`modal()`](./sandboxes-modal.md#modal) builds one with Claude Code installed. Pass `image` to use your own.
- **Root.** Modal runs every command as root, so [`modal()`](./sandboxes-modal.md#modal) sets `IS_SANDBOX=1`: Claude Code needs it before it skips its permission checks as root.
- **Lifetime.** Modal can't extend a sandbox's lifetime, so set `timeoutMs` above your longest run: see [`ModalOptions`](./sandboxes-modal.md#modaloptions).
- **`sandboxId`** is the Modal sandbox id (`sb-…`). Reattach with `modal.sandboxes.fromId(<sandboxId>)` from the Modal SDK, then `terminate()`. Some accounts' sandboxes don't appear in `sandboxes.list()`, so keep the id.
- **Host.** The Modal SDK needs Node 22 or later.
