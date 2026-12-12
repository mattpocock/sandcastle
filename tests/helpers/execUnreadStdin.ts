/**
 * A host process that runs one `exec` whose command never reads its stdin,
 * for tests/stdinPipeErrors.test.ts. Run as a separate Node process, because
 * an unhandled stream error ends the whole process. It prints how the `exec`
 * ended as a last line of JSON (see {@link ExecOutcome}).
 *
 *   node --import tsx tests/helpers/execUnreadStdin.ts <provider> <dir> <stdin bytes> [error code]
 *
 * With an error code, the command's stdin pipe fails with that error as soon
 * as it opens, for errors the host's own OS can't be made to give.
 */

import type { ChildProcess } from "node:child_process";
import { subscribe } from "node:diagnostics_channel";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";

/** Prints a line and fails, without reading stdin, under `sh` and cmd.exe. */
const COMMAND = "echo unread-stdin&& exit 3";

const [providerName, dir, stdinBytes, errorCode] = process.argv.slice(2);
if (dir === undefined || stdinBytes === undefined) {
  throw new Error(
    "usage: execUnreadStdin.ts <provider> <dir> <stdin bytes> [error code]",
  );
}

const open = async () => {
  if (providerName === "noSandbox") {
    return noSandbox().create({ worktreePath: dir, env: {} });
  }
  const provider = providerName === "podman" ? podman() : docker();
  if (provider.tag !== "bind-mount") {
    throw new Error(`expected a bind-mount provider, got ${provider.tag}`);
  }
  return provider.create({
    worktreePath: dir,
    hostRepoPath: dir,
    mounts: [{ hostPath: dir, sandboxPath: "/home/agent/workspace" }],
    env: {},
  });
};

const isChildProcess = (value: unknown): value is ChildProcess =>
  typeof value === "object" && value !== null && "spawnargs" in value;

/** Fails the stdin pipe of the process that runs {@link COMMAND}. */
const failStdinWith = (code: string): void => {
  // Node publishes each child process here as it is created.
  subscribe("child_process", (message) => {
    // Once `spawn` has returned, so the caller has its listeners on.
    process.nextTick(() => {
      const child =
        typeof message === "object" && message !== null && "process" in message
          ? message.process
          : undefined;
      if (
        isChildProcess(child) &&
        child.spawnargs.some((arg) => arg.includes(COMMAND))
      ) {
        child.stdin?.destroy(
          Object.assign(new Error(`write ${code}`), { code }),
        );
      }
    });
  });
};

const handle = await open();
if (errorCode !== undefined) {
  failStdinWith(errorCode);
}
const outcome = await handle
  .exec(COMMAND, { stdin: "x".repeat(Number(stdinBytes)) })
  .then(
    ({ exitCode, stdout }) => ({ exitCode, stdout: stdout.trim() }),
    (error: unknown) => ({ rejected: String(error) }),
  );
await handle.close();
process.stdout.write(`${JSON.stringify(outcome)}\n`);
