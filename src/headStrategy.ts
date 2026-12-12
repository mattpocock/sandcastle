import type { SandboxProvider } from "./SandboxProvider.js";

/**
 * Throws when the head branch strategy can't be used with the other options:
 * an isolated sandbox can't write to the host working directory, and with no
 * worktree there is nothing for `copyToWorktree` to copy into. `run()`,
 * `interactive()` and `createSandbox()` share it, so they reject alike.
 */
export const assertHeadStrategyUsable = (options: {
  readonly sandbox: SandboxProvider;
  readonly copyToWorktree?: readonly string[] | undefined;
}): void => {
  if (options.sandbox.tag === "isolated") {
    throw new Error(
      "head branch strategy is not supported with isolated providers",
    );
  }
  if (options.copyToWorktree && options.copyToWorktree.length > 0) {
    throw new Error(
      "copyToWorktree is not supported with head branch strategy. " +
        "In head mode the host working directory is bind-mounted directly.",
    );
  }
};
