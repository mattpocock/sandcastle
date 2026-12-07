/**
 * Podman sandbox provider — creates Podman containers with bind-mounts.
 *
 * Usage:
 *   import { podman } from "sandcastle/sandboxes/podman";
 *   await run({ agent: claudeCode("claude-opus-4-8"), sandbox: podman() });
 */

import { execFile, execFileSync, spawn } from "node:child_process";
import type { StdioOptions } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createBindMountSandboxProvider } from "../SandboxProvider.js";
import { checkedRunArgs, PODMAN_OWNED_RUN_FLAGS } from "../engineRunArgs.js";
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
import type { MountConfig, SelinuxLabel } from "../mountUtils.js";
import type { LinuxCapability } from "../LinuxCapability.js";
import {
  defaultImageName,
  resolveUserMounts,
  formatVolumeMount,
  processFileMountParents,
} from "../mountUtils.js";
import { MAX_TAIL_CHARS } from "../boundedTail.js";
import { registerShutdown } from "../shutdownRegistry.js";
import { engineEnv } from "../engineEnv.js";

export type { LinuxCapability } from "../LinuxCapability.js";

/**
 * The options of `podman()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-podman#podmanoptions}
 */
export interface PodmanOptions {
  /** The image each container starts from, `defaultImageName()` by default. */
  readonly imageName?: string;
  /** The SELinux label on every bind mount, `"z"` by default. */
  readonly selinuxLabel?: SelinuxLabel;
  /** The user namespace for rootless Podman, `"keep-id"` by default, or `false` for rootful Podman. */
  readonly userns?: "keep-id" | false;
  /** The UID of the image's `agent` user, `1000` by default, which must match the `Containerfile`. */
  readonly containerUid?: number;
  /** The GID of the image's `agent` user, `1000` by default, which must match the `Containerfile`. */
  readonly containerGid?: number;
  /** Extra host paths to bind-mount into the sandbox. */
  readonly mounts?: readonly MountConfig[];
  /** Environment variables for the sandbox, merged at launch with the agent provider's env. */
  readonly env?: Record<string, string>;
  /** The Podman network or networks to attach the container to. */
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
   * Extra `podman run` flags, for the ones Sandcastle has no option for.
   * They go after Sandcastle's own flags and before the image, as is:
   *
   * - `["--security-opt", "no-new-privileges"]` → no process can gain privileges (setuid, file capabilities)
   * - `["--init"]` → an init process as PID 1, which reaps zombies and forwards signals
   *
   * A flag Sandcastle sets itself, or has an option for (`-e`, `-v`,
   * `--user`, `--userns`, `--network`, `--entrypoint`, `--name`, `-d`…),
   * throws when `podman()` is called, naming the option to use instead.
   * Every other flag is passed through unchecked, including ones that weaken
   * the container, such as `--privileged`.
   */
  readonly runArgs?: readonly string[];
}

/**
 * Returns a bind-mount sandbox provider that runs the agent in a Podman container.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-podman#podman}
 */
export const podman = (options?: PodmanOptions): SandboxProvider => {
  const runArgs = checkedRunArgs("podman", options, PODMAN_OWNED_RUN_FLAGS);
  const configuredImageName = options?.imageName;
  const selinuxLabel = options?.selinuxLabel ?? "z";
  const userns = options?.userns ?? "keep-id";
  const containerUid = options?.containerUid ?? 1000;
  const containerGid = options?.containerGid ?? 1000;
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
    name: "podman",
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

      // Build volume mount strings with optional SELinux label (internal + user mounts)
      const allMounts = [...createOptions.mounts, ...userMounts];
      const volumeMounts = allMounts.map((m) =>
        formatVolumeMount(m, selinuxLabel),
      );

      // Resolve image name
      const imageName =
        configuredImageName ?? defaultImageName(createOptions.hostRepoPath);

      // Pre-flight: check Podman Machine on macOS/Windows
      if (process.platform === "darwin" || process.platform === "win32") {
        await checkPodmanMachine();
      }

      // Pre-flight: verify image exists locally
      await checkImageExists(imageName);

      // Values reach `podman run` through its own env, not its command line.
      const { flags: envArgs, childEnv } = engineEnv({
        ...createOptions.env,
        HOME: "/home/agent",
      });
      const volumeArgs = volumeMounts.flatMap((v) => ["-v", v]);
      const usernsArgs =
        userns === false
          ? []
          : [`--userns=keep-id:uid=${containerUid},gid=${containerGid}`];
      const userArgs = ["--user", `${containerUid}:${containerGid}`];
      const network = options?.network;
      const networks =
        network === undefined || network === "" ? [] : [network].flat();
      const networkArgs = networks.flatMap((n) => ["--network", n]);
      const groupArgs = (options?.groups ?? []).flatMap((g) => [
        "--group-add",
        String(g),
      ]);
      const capDropArgs = (options?.capDrop ?? []).flatMap((cap) => [
        "--cap-drop",
        cap,
      ]);
      const deviceArgs = (options?.devices ?? []).flatMap((d) => [
        "--device",
        d,
      ]);
      const cpusArgs =
        options?.cpus === undefined ? [] : ["--cpus", String(options.cpus)];
      const memoryArgs =
        options?.memory === undefined
          ? []
          : ["--memory", options.memory, "--memory-swap", options.memory];
      const pidsLimitArgs =
        options?.pidsLimit === undefined
          ? []
          : ["--pids-limit", String(options.pidsLimit)];

      // Start container via podman run
      await new Promise<void>((resolve, reject) => {
        execFile(
          "podman",
          [
            "run",
            "-d",
            "--name",
            containerName,
            ...userArgs,
            ...usernsArgs,
            ...networkArgs,
            ...groupArgs,
            ...capDropArgs,
            ...deviceArgs,
            ...cpusArgs,
            ...memoryArgs,
            ...pidsLimitArgs,
            "-w",
            worktreePath,
            ...envArgs,
            ...volumeArgs,
            "--entrypoint",
            "sleep",
            ...runArgs,
            imageName,
            "infinity",
          ],
          { env: childEnv },
          (error) => {
            if (error) {
              reject(new Error(`podman run failed: ${error.message}`));
            } else {
              resolve();
            }
          },
        );
      });

      // Create parent directories for file mounts and chown to the container user
      for (const dir of parentDirsToCreate) {
        await new Promise<void>((resolve, reject) => {
          execFile(
            "podman",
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
      // `--time 0`: PID 1 is `sleep infinity`, which ignores SIGTERM, so a
      // plain `rm -f` waits out the 10 s StopTimeout before SIGKILL. The 5 s
      // timeout below would kill that `rm` mid-stop and leave the container
      // in `Stopping` indefinitely.
      // The 5 s wait keeps Ctrl+C from hanging on a wedged engine. Under load
      // `rm` can take longer (an exec session can take many seconds to shut
      // down), so when the wait runs out or `rm` fails, a detached `rm` takes
      // over and finishes the removal after this process exits.
      const removeArgs = ["rm", "-f", "--time", "0", containerName];
      const removeContainerSync = () => {
        try {
          execFileSync("podman", removeArgs, {
            stdio: "ignore",
            timeout: 5000,
          });
        } catch {
          try {
            const detachedRemove = spawn("podman", removeArgs, {
              detached: true,
              windowsHide: true,
              stdio: "ignore",
            });
            detachedRemove.on("error", () => {
              /* best-effort */
            });
            detachedRemove.unref();
          } catch {
            /* best-effort */
          }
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
                ? spawn("podman", args, { stdio: ["ignore", "pipe", "pipe"] })
                : spawn("podman", args, { stdio: ["pipe", "pipe", "pipe"] });

            if (stdin !== undefined) {
              proc.stdin?.write(stdin);
              proc.stdin?.end();
            }

            proc.on("error", (error: Error) => {
              reject(new Error(`podman exec failed: ${error.message}`));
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
            const podmanArgs = ["exec"];
            // Allocate a pseudo-terminal when stdin looks like a TTY
            if (
              "isTTY" in opts.stdin &&
              (opts.stdin as { isTTY?: boolean }).isTTY === true
            ) {
              podmanArgs.push("-it");
            } else {
              podmanArgs.push("-i");
            }
            if (opts.cwd !== undefined && opts.cwd !== "") {
              podmanArgs.push("-w", opts.cwd);
            }
            podmanArgs.push(containerName, ...args);

            const proc = spawn("podman", podmanArgs, {
              stdio: [opts.stdin, opts.stdout, opts.stderr] as StdioOptions,
            });

            proc.on("error", (error: Error) => {
              reject(new Error(`podman exec failed: ${error.message}`));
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
              "podman",
              ["cp", hostPath, `${containerName}:${sandboxPath}`],
              (error) => {
                if (error) {
                  reject(new Error(`podman cp (in) failed: ${error.message}`));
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
              "podman",
              ["cp", `${containerName}:${sandboxPath}`, hostPath],
              (error) => {
                if (error) {
                  reject(new Error(`podman cp (out) failed: ${error.message}`));
                } else {
                  resolve();
                }
              },
            );
          }),

        close: async (): Promise<void> => {
          unregisterShutdown();
          await new Promise<void>((resolve, reject) => {
            execFile(
              "podman",
              ["rm", "-f", "--time", "0", containerName],
              (error) => {
                if (error) {
                  reject(new Error(`podman rm failed: ${error.message}`));
                } else {
                  resolve();
                }
              },
            );
          });
        },
      };

      return handle;
    },
  });
};

// Re-export for backwards compatibility
export { defaultImageName } from "../mountUtils.js";

const checkImageExists = async (imageName: string): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    execFile("podman", ["image", "inspect", imageName], (error) => {
      if (error) {
        reject(
          new Error(
            `Image '${imageName}' not found locally. Build it first with 'podman build -t ${imageName} .'`,
          ),
        );
      } else {
        resolve();
      }
    });
  });

const podmanMachineError = () =>
  new Error(
    "Podman Machine is not running. Run 'podman machine init && podman machine start' first.",
  );

const checkPodmanMachine = async (): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    execFile(
      "podman",
      ["machine", "list", "--format", "json"],
      (error, stdout) => {
        if (error) {
          reject(podmanMachineError());
          return;
        }
        try {
          const machines: unknown = JSON.parse(stdout);
          if (
            Array.isArray(machines) &&
            machines.some((m) => isRunningMachine(m))
          ) {
            resolve();
          } else {
            reject(podmanMachineError());
          }
        } catch {
          reject(podmanMachineError());
        }
      },
    );
  });

/** One entry of `podman machine list --format json` that reports it is running. */
const isRunningMachine = (machine: unknown): boolean =>
  typeof machine === "object" &&
  machine !== null &&
  "Running" in machine &&
  machine.Running === true;
