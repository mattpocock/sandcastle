import { spawn, spawnSync } from "node:child_process";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { existsSync, lstatSync, readlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  BindMountCreateOptions,
  BindMountSandboxHandle,
  BindMountSandboxProvider,
  ExecResult,
} from "@ai-hero/sandcastle";
import { createBindMountSandboxProvider } from "@ai-hero/sandcastle";

/**
 * A bind-mount sandbox provider that lays out its mounts the way a container
 * engine (`docker()`, `podman()`) does, using Bubblewrap so it runs on a
 * plain Linux host or CI runner with no image to build: a fresh root holding
 * the host's system dirs read-only, and each mount at its `sandboxPath`,
 * parents before children, as Docker sorts them. Nothing else from the host
 * is visible, so a host path that isn't mounted is missing, as in a container.
 * The real `bwrap()` is not this: it mounts every path at its host path.
 */
export const bwrapContainer = (): BindMountSandboxProvider =>
  createBindMountSandboxProvider({
    name: "bwrap-container",
    create: async (options) => createHandle(options),
  });

/** Whether Bubblewrap can start a sandbox here. */
export const bwrapWorks = (): boolean =>
  process.platform === "linux" &&
  spawnSync("bwrap", ["--ro-bind", "/", "/", "true"]).status === 0;

const SYSTEM_DIRS = ["/usr", "/etc", "/bin", "/sbin", "/lib", "/lib64"];

/** The host's system dirs, read-only, each symlink kept a symlink. */
const systemArgs = (): string[] =>
  SYSTEM_DIRS.filter((dir) => existsSync(dir)).flatMap((dir) =>
    lstatSync(dir).isSymbolicLink()
      ? ["--symlink", readlinkSync(dir), dir]
      : ["--ro-bind", dir, dir],
  );

const depth = (p: string): number => p.split("/").filter(Boolean).length;

const createHandle = async (
  options: BindMountCreateOptions,
): Promise<BindMountSandboxHandle> => {
  const home = await mkdtemp(path.join(tmpdir(), "bwrap-container-home-"));
  const worktreePath =
    options.mounts.find((m) => m.hostPath === options.worktreePath)
      ?.sandboxPath ?? "/home/agent/workspace";
  // Shallowest first; same-depth mounts keep their order.
  const depths = options.mounts.map((m) => depth(m.sandboxPath));
  const mounts = Array.from({ length: Math.max(0, ...depths) + 1 }, (_, d) =>
    options.mounts.filter((m) => depth(m.sandboxPath) === d),
  ).flat();
  const baseArgs = [
    ...systemArgs(),
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
    "--bind",
    home,
    "/home/agent",
    ...mounts.flatMap((m) => [
      m.readonly === true ? "--ro-bind" : "--bind",
      m.hostPath,
      m.sandboxPath,
    ]),
    "--unshare-all",
    "--die-with-parent",
    "--clearenv",
    "--setenv",
    "PATH",
    "/usr/local/bin:/usr/bin:/bin",
    "--setenv",
    "HOME",
    "/home/agent",
  ];
  const hostPathOf = (sandboxPath: string): string => {
    // The deepest mount holding it, which is the one on top.
    const mount = mounts.reduce<(typeof mounts)[number] | undefined>(
      (found, m) =>
        sandboxPath === m.sandboxPath ||
        sandboxPath.startsWith(`${m.sandboxPath}/`)
          ? m
          : found,
      undefined,
    );
    if (mount === undefined) {
      throw new Error(`${sandboxPath} is not in a mount`);
    }
    return path.join(
      mount.hostPath,
      path.posix.relative(mount.sandboxPath, sandboxPath),
    );
  };
  return {
    worktreePath,
    exec: async (command, execOptions) =>
      new Promise<ExecResult>((resolve, reject) => {
        const proc = spawn(
          "bwrap",
          [
            ...baseArgs,
            "--chdir",
            execOptions?.cwd ?? worktreePath,
            "sh",
            "-c",
            command,
          ],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        let stdout = "";
        let stderr = "";
        proc.stdout.on("data", (chunk: Buffer) => {
          stdout += chunk.toString();
        });
        proc.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        proc.on("error", reject);
        proc.on("close", (code) => {
          for (const line of stdout.split("\n").filter(Boolean)) {
            execOptions?.onLine?.(line);
          }
          resolve({ stdout, stderr, exitCode: code ?? 1 });
        });
      }),
    copyFileIn: async (hostPath, sandboxPath) =>
      copyFile(hostPath, hostPathOf(sandboxPath)),
    copyFileOut: async (sandboxPath, hostPath) =>
      copyFile(hostPathOf(sandboxPath), hostPath),
    close: async () => {
      await rm(home, { recursive: true, force: true });
    },
  };
};
