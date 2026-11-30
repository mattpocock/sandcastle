# Session API

The helpers Sandcastle uses to find agent session files on the host and move them between the host and a sandbox. Sandcastle calls them when it captures or resumes a session. Use them to script the same moves yourself. [Sessions and structured output](./sessions-and-structured-output.md) teaches how capture and resume work.

## `transferClaudeSession()`

```ts
// #region imports
import { transferClaudeSession } from "@ai-hero/sandcastle";
// #endregion

transferClaudeSession satisfies (
  jsonl: string,
  fromCwd: string,
  toCwd: string,
) => string;
```

Rewrites a Claude Code session so it belongs to another directory. It takes the session file's contents, `jsonl`, and returns them with each entry's top-level `cwd` that equals `fromCwd` changed to `toCwd`. It reads and writes no files. A line that isn't a JSON object, such as a half-written last line, is kept as it is. It raises no errors.

Learn: [Agent session](./sessions-and-structured-output.md#agent-session).

## `transferCodexSession()`

```ts
// #region imports
import { transferCodexSession } from "@ai-hero/sandcastle";
// #endregion

transferCodexSession satisfies (
  jsonl: string,
  fromCwd: string,
  toCwd: string,
) => string;
```

Rewrites a Codex session so it belongs to another directory. It does the same rewrite as [`transferClaudeSession()`](#transferclaudesession), which covers the `payload.cwd` of Codex's `session_meta` entry too. It reads and writes no files, and raises no errors.

Learn: [Agent session](./sessions-and-structured-output.md#agent-session).

## `encodeProjectPath()`

```ts
// #region imports
import { encodeProjectPath } from "@ai-hero/sandcastle";
// #endregion

encodeProjectPath satisfies (cwd: string) => string;
```

Returns the directory name Claude Code gives the sessions of `cwd`, under `~/.claude/projects/`. Every character that isn't an ASCII letter or digit becomes `-`. A name longer than 200 characters is cut to 200 and ends with a hash of the full path. A trailing path separator is ignored.

Learn: [Agent session](./sessions-and-structured-output.md#agent-session).

## `claudeHostSessionPath()`

```ts
// #region imports
import { claudeHostSessionPath } from "@ai-hero/sandcastle";
// #endregion

claudeHostSessionPath satisfies (
  cwd: string,
  id: string,
  projectsDir?: string,
) => string;
```

Returns the host path of the Claude Code session `id` for the directory `cwd`: `<projectsDir>/<encoded cwd>/<id>.jsonl`, with the directory name from [`encodeProjectPath()`](#encodeprojectpath). `projectsDir` defaults to `~/.claude/projects`. It doesn't check that the file exists.

Learn: [Agent session](./sessions-and-structured-output.md#agent-session).

## `claudeSandboxSessionPath()`

```ts
// #region imports
import { claudeSandboxSessionPath } from "@ai-hero/sandcastle";
// #endregion

claudeSandboxSessionPath satisfies (
  cwd: string,
  id: string,
  projectsDir: string,
) => string;
```

Returns the path of the Claude Code session `id` inside a sandbox, for the sandbox directory `cwd`. It builds the same path as [`claudeHostSessionPath()`](#claudehostsessionpath), always with `/` separators, so it holds on a Windows host too. `projectsDir` is the sandbox's projects directory, and has no default.

Learn: [Session resume](./sessions-and-structured-output.md#session-resume).

## `findClaudeSessionOnHost()`

```ts
// #region imports
import { findClaudeSessionOnHost } from "@ai-hero/sandcastle";
import type { HostSessionLookup } from "@ai-hero/sandcastle";
// #endregion

findClaudeSessionOnHost satisfies (
  id: string,
  projectsDir?: string,
) => Promise<HostSessionLookup>;
```

Finds the Claude Code session `id` on the host, whatever directory it belongs to. It looks for `<id>.jsonl` in each directory under `projectsDir`, which defaults to `~/.claude/projects`, and resolves to a [`HostSessionLookup`](#hostsessionlookup). It never rejects: a missing session, or a missing `projectsDir`, resolves with `path: undefined`.

Learn: [Session resume](./sessions-and-structured-output.md#session-resume).

## `findCodexSessionOnHost()`

```ts
// #region imports
import { findCodexSessionOnHost } from "@ai-hero/sandcastle";
import type { HostSessionLookup } from "@ai-hero/sandcastle";
// #endregion

findCodexSessionOnHost satisfies (
  id: string,
  sessionsDir?: string,
) => Promise<HostSessionLookup>;
```

Finds the Codex session `id` on the host. It searches `sessionsDir`, which defaults to `~/.codex/sessions`, and its dated subdirectories for `rollout-*-<id>.jsonl`, and resolves to a [`HostSessionLookup`](#hostsessionlookup). It never rejects: a missing session, or a missing `sessionsDir`, resolves with `path: undefined`.

Learn: [Session resume](./sessions-and-structured-output.md#session-resume).

## `HostSessionLookup`

```ts
interface HostSessionLookup {
  readonly path: string | undefined;
  readonly searchedRoot: string;
}

// #region check
import type { HostSessionLookup as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<HostSessionLookup, Source> = true;
// #endregion
```

What [`findClaudeSessionOnHost()`](#findclaudesessiononhost) and [`findCodexSessionOnHost()`](#findcodexsessiononhost) resolve to. `path` is the session file's absolute path, or `undefined` when no session has that id. `searchedRoot` is the directory searched, for a not-found message.

Learn: [Session resume](./sessions-and-structured-output.md#session-resume).
