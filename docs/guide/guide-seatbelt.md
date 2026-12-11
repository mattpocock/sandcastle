# Run Sandcastle with Seatbelt on macOS

By the end of this page, your agent runs under [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt), the [native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) for macOS. It uses Seatbelt, the process sandbox macOS ships.

This page assumes you know:

- [The pieces of a run](./pieces-of-a-run.md): the agent provider, the sandbox provider and the prompt.
- [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider): what the agent can read, write and reach.
- [Containment](./kinds-of-sandbox.md#containment): what a native sandbox doesn't protect against.
- [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env): where the agent's login goes.

## 1. Check your Mac

[`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) needs macOS 14 or later. It runs the system's `/usr/bin/sandbox-exec`, so there is nothing to install. The [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) entry lists the macOS tools it sets up for the agent, such as the Xcode shims.

Start Sandcastle outside any other Seatbelt sandbox. macOS refuses to nest them. Inside one, [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) throws [`NativeSandboxUnavailableError`](./errors.md#nativesandboxunavailableerror).

## 2. Close the network, if the agent needs none

By default the agent shares your host's network. Pass [`network`](./sandboxes-seatbelt.md#seatbeltoptions) as `"none"` to cut off every IP connection, localhost included:

```typescript
// #region imports
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

const sandbox = seatbelt({ network: "none" });
```

With no network, nothing can be cloned or installed. The agent can't reach its own API either. Use it only for an agent that needs neither.

## 3. Allow a headless browser's Mach services

Some programs register a Mach service of their own when they start. The sandbox refuses that by default.

Headless Chromium is one. Playwright, Puppeteer and `chrome-headless-shell` all run it. It fails with this error:

```text
bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.<pid>: Permission denied (1100)
```

Allow its services with [`machServices`](./sandboxes-seatbelt.md#seatbeltoptions). The browser must be readable, so mount it read-only:

```typescript
// #region imports
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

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

Run the browser with `--no-sandbox`, because macOS refuses to nest Seatbelt sandboxes. This setup is tested with headless Chromium only. It isn't tested with headed Chrome or other browsers.

[`SeatbeltOptions`](./sandboxes-seatbelt.md#seatbeltoptions) lists every option.

## 4. Watch a folder

On macOS, `fs.watch` on a directory uses FSEvents. So does the recursive watch mode of test runners, bundlers and dev servers. The sandbox refuses FSEvents by default, so these watchers fail at once. The error is often this one:

```text
EMFILE: too many open files, watch
```

Watching a single file still works.

Switch the watcher to polling. A polling watcher reads only the files it watches. Each tool has its own switch:

- `CHOKIDAR_USEPOLLING=1` for tools built on chokidar;
- `server.watch.usePolling` in Vite and Vitest;
- `watchOptions.poll` in webpack.

If polling won't do, pass [`fsevents`](./sandboxes-seatbelt.md#seatbeltoptions) as `true`:

```typescript
// #region imports
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

const sandbox = seatbelt({ fsevents: true });
```

FSEvents then shows the agent the names of files outside its readable paths, and when they change. Turn it on only if that is acceptable.

## 5. Run the agent

Put the agent's login in [`.sandcastle/.env`](./pieces-of-a-run.md#agent-logins-and-env), then pass [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) as the `sandbox` option of [`run()`](./run.md#run):

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: seatbelt(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## The complete main file

This main file lets the agent drive headless Chromium:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

const browsers = "/Users/me/Library/Caches/ms-playwright";

await run({
  agent: claudeCode("opus"),
  sandbox: seatbelt({
    machServices: {
      register: ["org.chromium.*"],
      lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"],
    },
    mounts: [{ hostPath: browsers, sandboxPath: browsers, readonly: true }],
  }),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent with Seatbelt on macOS:

- [Claude Code](./guide-claude-code-seatbelt.md)
- [Codex](./guide-codex-seatbelt.md)
- [GitHub Copilot CLI](./guide-copilot-seatbelt.md)
- [Cursor](./guide-cursor-seatbelt.md)
- [OpenCode](./guide-opencode-seatbelt.md)
- [Pi](./guide-pi-seatbelt.md)
- [Mistral Vibe](./guide-vibe-seatbelt.md)
