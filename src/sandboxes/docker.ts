/**
 * Docker sandbox provider — wraps DockerLifecycle into a SandboxProvider.
 *
 * Usage:
 *   import { docker } from "sandcastle/sandboxes/docker";
 *   await run({ agent: claudeCode("claude-opus-5-5"), sandbox: docker() });
 */

import { execFile, execFileSync, spawn } from "node:child_process";
import type { StdioOptions } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import {
  dockerRunArgs,
  startContainer,
  removeContainer,
} from "../DockerLifecycle.js";
import type { LinuxCapability } from "../DockerLifecycle.js";
import { createBindMountSandboxProvider } from "../SandboxProvider.js";
import {
  collectEngineExec,
  shellArgsReportingExit,
} from "./engineExitStatus.js";
import type {
  SandboxProvider,
  BindMountCreateOptions,
  BindMountSandboxHandle,
  ExecResult,
  InteractiveExecOptions,
} from "../SandboxProvider.js";
import type { MountConfig } from "../MountConfig.js";
import type { SelinuxLabel } from "../mountUtils.js";
import {
  defaultImageName,
  resolveUserMounts,
  processFileMountParents,
} from "../mountUtils.js";
import { MAX_TAIL_CHARS } from "../boundedTail.js";
import { registerShutdown } from "../shutdownRegistry.js";

/**
 * The options of `docker()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-docker#dockeroptions}
 */
export interface DockerOptions {
  /** The image each container starts from, `defaultImageName()` by default. */
  readonly imageName?: string;
  /** The UID of the image's `agent` user, which must match the UID the image was built with. */
  readonly containerUid?: number;
  /** The GID of the image's `agent` user, which must match the GID the image was built with. */
  readonly containerGid?: number;
  /** The SELinux label on every bind mount, `"z"` by default. */
  readonly selinuxLabel?: SelinuxLabel;
  /** Extra host paths to bind-mount into the sandbox. */
  readonly mounts?: readonly MountConfig[];
  /** Environment variables for the sandbox, merged at launch with the agent provider's env. */
  readonly env?: Record<string, string>;
  /** The Docker network or networks to attach the container to. */
  readonly network?: string | readonly string[];
  /** Supplementary groups for the container user, by name or GID, via `--group-add`. */
  readonly groups?: readonly (string | number)[];
  /** Linux capabilities to drop from the container, via `--cap-drop`. */
  readonly capDrop?: readonly LinuxCapability[];
  /** Host devices to expose to the container, via `--device`. */
  readonly devices?: readonly string[];
  /** How many characters of each output stream an `exec` keeps for its `ExecResult`, 64 KiB by default. */
  readonly maxOutputTailChars?: number;
  /** The CPUs the container may use, via `--cpus`. */
  readonly cpus?: number;
  /** The container's memory cap with no swap, via `--memory` and `--memory-swap`. */
  readonly memory?: string;
  /** The most processes the container may run, via `--pids-limit`. */
  readonly pidsLimit?: number;
  /**
   * Extra `docker run` flags, for the ones Sandcastle has no option for.
   * They go after Sandcastle's own flags and before the image, as is:
   *
   * - `["--security-opt", "no-new-privileges"]` → no process can gain privileges (setuid, file capabilities)
   * - `["--init"]` → an init process as PID 1, which reaps zombies and forwards signals
   *
   * A flag Sandcastle sets itself, or has an option for (`-e`, `-v`,
   * `--user`, `--network`, `--name`, `-d`…), throws when `docker()` is
   * called, naming the option to use instead. Every other flag is passed
   * through unchecked, including ones that weaken the container, such as
   * `--privileged`.
   */
  readonly runArgs?: readonly string[];
}

/**
 * Returns a bind-mount sandbox provider that runs the agent in a Docker container.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-docker#docker}
 */
export const docker = (options?: DockerOptions): SandboxProvider => {
  const runArgs = dockerRunArgs(options);
  const configuredImageName = options?.imageName;
  const selinuxLabel = options?.selinuxLabel ?? "z";
  const maxOutputTailChars = options?.maxOutputTailChars ?? MAX_TAIL_CHARS;
  const sandboxHomedir = "/home/agent";
  const userMounts = options?.mounts
    ? resolveUserMounts(options.mounts, sandboxHomedir)
    : [];
  // Validate file mounts and collect parent dirs to create at container start.
  // Throws at construction time if any file mount parent is outside sandboxHomedir.
  const parentDirsToCreate = processFileMountParents(
    userMounts,
    sandboxHomedir,
  );

  return createBindMountSandboxProvider({
    name: "docker",
    env: options?.env,
    sandboxHomedir,
    create: async (
      createOptions: BindMountCreateOptions,
    ): Promise<BindMountSandboxHandle> => {
      const containerName = `sandcastle-${randomUUID()}`;

      const worktreePath =
        createOptions.mounts.find(
          (m) => m.hostPath === createOptions.worktreePath,
        )?.sandboxPath ?? "/home/agent/workspace";

      // Build volume mount list (internal mounts + user-provided mounts)
      const allMounts = [...createOptions.mounts, ...userMounts];
      const volumeMounts = allMounts.map((m) => ({
        hostPath: m.hostPath,
        sandboxPath: m.sandboxPath,
        readonly: m.readonly,
      }));

      // Resolve image name
      const imageName =
        configuredImageName ?? defaultImageName(createOptions.hostRepoPath);

      const containerUid = options?.containerUid ?? process.getuid?.() ?? 1000;
      const containerGid = options?.containerGid ?? process.getgid?.() ?? 1000;

      // Pre-flight: verify image exists and UID matches
      await checkImageUid(imageName, containerUid);

      // Start container
      await Effect.runPromise(
        startContainer(
          containerName,
          imageName,
          {
            ...createOptions.env,
            HOME: "/home/agent",
          },
          {
            volumeMounts,
            workdir: worktreePath,
            user: `${containerUid}:${containerGid}`,
            network: options?.network,
            groups: options?.groups,
            capDrop: options?.capDrop,
            devices: options?.devices,
            cpus: options?.cpus,
            memory: options?.memory,
            pidsLimit: options?.pidsLimit,
            selinuxLabel,
            runArgs,
          },
        ),
      );

      // Create parent directories for file mounts and chown to the container user
      for (const dir of parentDirsToCreate) {
        await new Promise<void>((resolve, reject) => {
          execFile(
            "docker",
            [
              "exec",
              "--user",
              "0:0",
              containerName,
              "sh",
              "-c",
              `mkdir -p "$1" && chown "$2" "$1"`,
              "sh",
              dir,
              `${containerUid}:${containerGid}`,
            ],
            (error) => {
              if (error) {
                reject(
                  new Error(
                    `Failed to create parent directory '${dir}' in container: ${error.message}`,
                  ),
                );
              } else {
                resolve();
              }
            },
          );
        });
      }

      // Register synchronous container cleanup via the shared shutdown registry
      // so concurrent sandboxes share a single exit/SIGINT/SIGTERM listener
      // instead of tripping Node's MaxListenersExceededWarning.
      const removeContainerSync = () => {
        try {
          execFileSync("docker", ["rm", "-f", containerName], {
            stdio: "ignore",
          });
        } catch {
          /* best-effort */
        }
      };
      const unregisterShutdown = registerShutdown(removeContainerSync);

      const handle: BindMountSandboxHandle = {
        worktreePath,
        sandboxId: containerName,

        exec: async (
          command: string,
          opts?: {
            onLine?: (line: string) => void;
            cwd?: string;
            sudo?: boolean;
            stdin?: string;
          },
        ): Promise<ExecResult> => {
          const args = ["exec"];
          // Elevate by running as root through the engine, not a `sudo`
          // prefix: the image needs no sudo binary, and the whole command
          // (`a && b`, not just `a`) runs as root.
          if (opts?.sudo === true) {
            args.push("--user", "0:0");
          }
          if (opts?.stdin !== undefined) {
            args.push("-i");
          }
          if (opts?.cwd !== undefined && opts.cwd !== "") {
            args.push("-w", opts.cwd);
          }
          args.push(containerName, ...shellArgsReportingExit(command));

          return new Promise((resolve, reject) => {
            const stdin = opts?.stdin;
            // Two literal `stdio` tuples, so the types know stdout and stderr
            // are always piped.
            const proc =
              stdin === undefined
                ? spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] })
                : spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });

            if (stdin !== undefined) {
              proc.stdin?.write(stdin);
              proc.stdin?.end();
            }

            proc.on("error", (error: Error) => {
              reject(new Error(`docker exec failed: ${error.message}`));
            });

            collectEngineExec(
              proc,
              { onLine: opts?.onLine, maxOutputTailChars },
              resolve,
            );
          });
        },

        interactiveExec: async (
          args: string[],
          opts: InteractiveExecOptions,
        ): Promise<{ exitCode: number }> =>
          new Promise((resolve, reject) => {
            const dockerArgs = ["exec"];
            // Allocate a pseudo-terminal when stdin looks like a TTY
            if (
              "isTTY" in opts.stdin &&
              (opts.stdin as { isTTY?: boolean }).isTTY === true
            ) {
              dockerArgs.push("-it");
            } else {
              dockerArgs.push("-i");
            }
            if (opts.cwd !== undefined && opts.cwd !== "") {
              dockerArgs.push("-w", opts.cwd);
            }
            dockerArgs.push(containerName, ...args);

            const proc = spawn("docker", dockerArgs, {
              stdio: [opts.stdin, opts.stdout, opts.stderr] as StdioOptions,
            });

            proc.on("error", (error: Error) => {
              reject(new Error(`docker exec failed: ${error.message}`));
            });

            proc.on("close", (code: number | null) => {
              resolve({ exitCode: code ?? 1 });
            });
          }),
        copyFileIn: async (
          hostPath: string,
          sandboxPath: string,
        ): Promise<void> =>
          new Promise((resolve, reject) => {
            execFile(
              "docker",
              ["cp", hostPath, `${containerName}:${sandboxPath}`],
              (error) => {
                if (error) {
                  reject(new Error(`docker cp (in) failed: ${error.message}`));
                } else {
                  resolve();
                }
              },
            );
          }),

        copyFileOut: async (
          sandboxPath: string,
          hostPath: string,
        ): Promise<void> =>
          new Promise((resolve, reject) => {
            execFile(
              "docker",
              ["cp", `${containerName}:${sandboxPath}`, hostPath],
              (error) => {
                if (error) {
                  reject(new Error(`docker cp (out) failed: ${error.message}`));
                } else {
                  resolve();
                }
              },
            );
          }),

        close: async (): Promise<void> => {
          unregisterShutdown();
          await Effect.runPromise(removeContainer(containerName));
        },
      };

      return handle;
    },
  });
};

export type { LinuxCapability } from "../DockerLifecycle.js";

// Re-export for backwards compatibility
export { defaultImageName } from "../mountUtils.js";

const checkImageUid = async (
  imageName: string,
  expectedUid: number,
): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    execFile(
      "docker",
      ["image", "inspect", imageName, "--format", "{{.Config.User}}"],
      (error, stdout) => {
        if (error) {
          reject(
            new Error(
              `Image '${imageName}' not found locally. Build it first with 'sandcastle docker build-image'.`,
            ),
          );
          return;
        }
        const imageUser = (stdout ?? "").trim();
        if (!imageUser) {
          // No USER directive in image — skip check
          resolve();
          return;
        }
        const uidPart = imageUser.split(":")[0] ?? "";
        const imageUid = Number.parseInt(uidPart, 10);
        if (isNaN(imageUid)) {
          // Non-numeric user (e.g. "agent") — can't compare, skip check
          resolve();
          return;
        }
        if (imageUid === expectedUid) {
          resolve();
        } else {
          reject(
            new Error(
              `UID mismatch: image '${imageName}' was built with UID ${imageUid}, ` +
                `but the expected UID is ${expectedUid}. ` +
                `Rebuild the image with 'sandcastle docker build-image', ` +
                `or pass containerUid: ${imageUid} to docker() to match the image.`,
            ),
          );
        }
      },
    );
  });
