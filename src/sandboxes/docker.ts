/**
 * Docker sandbox provider — wraps DockerLifecycle into a SandboxProvider.
 *
 * Usage:
 *   import { docker } from "sandcastle/sandboxes/docker";
 *   await run({ agent: claudeCode("opus"), sandbox: docker() });
 */

import { execFile, execFileSync, spawn } from "node:child_process";
import type { StdioOptions } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import {
  dockerRunArgs,
  startContainer,
  takeEntrypoint,
  removeContainer,
} from "../DockerLifecycle.js";
import type { LinuxCapability } from "../DockerLifecycle.js";
import { createBindMountSandboxProvider } from "../SandboxProvider.js";
import { engineExec } from "./engineExec.js";
import { inspectImage } from "./engineImage.js";
import type {
  SandboxProvider,
  BindMountCreateOptions,
  BindMountSandboxHandle,
  InteractiveExecOptions,
} from "../SandboxProvider.js";
import type { MountConfig } from "../MountConfig.js";
import type { SelinuxLabel } from "../mountUtils.js";
import {
  defaultImageName,
  resolveUserMounts,
  processFileMountParents,
} from "../mountUtils.js";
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
  // PID 1 is Sandcastle's (see hostTiedContainer.ts), so an `--entrypoint`
  // in runArgs runs under it, like the image's own.
  const { runArgs, entrypoint } = takeEntrypoint(dockerRunArgs(options));
  const configuredImageName = options?.imageName;
  const selinuxLabel = options?.selinuxLabel ?? "z";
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
      const image = await inspectRunImage(imageName);
      checkImageUid(imageName, image.user, containerUid);

      // Start container
      const container = await Effect.runPromise(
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
            command: imageCommand(image, entrypoint),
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

        exec: engineExec({
          engine: "docker",
          containerName,
          maxOutputTailChars: options?.maxOutputTailChars,
        }),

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
          // The CLI exits once the engine has removed the container, but it
          // may have exited on its own with the container still there, so
          // `rm -f` it either way (a no-op when it's gone).
          await container.release(10_000);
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

/** What `docker()` reads from the image before it starts a container. */
interface RunImage {
  /** Its `USER`, or `""`. */
  readonly user: string;
  readonly entrypoint: readonly string[];
  readonly cmd: readonly string[];
}

/** A list of strings from the image's config, or none for anything else. */
const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(String) : [];

/** The image's config, as `docker image inspect` prints it in JSON. */
const parseConfig = (json: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null
      ? Object.fromEntries(Object.entries(parsed))
      : {};
  } catch {
    return {};
  }
};

const inspectRunImage = async (imageName: string): Promise<RunImage> => {
  const config = parseConfig(
    await inspectImage({
      engine: "docker",
      imageName,
      format: "{{json .Config}}",
      notBuilt: `Image '${imageName}' not found locally. Build it first with 'sandcastle docker build-image'.`,
    }),
  );
  return {
    user: typeof config["User"] === "string" ? config["User"].trim() : "",
    entrypoint: stringList(config["Entrypoint"]),
    cmd: stringList(config["Cmd"]),
  };
};

/**
 * What the container would have run as PID 1: the image's entrypoint and
 * command, or the `--entrypoint` from runArgs, which drops the image's
 * command, as `docker run` does.
 */
const imageCommand = (
  image: RunImage,
  entrypoint: string | undefined,
): readonly string[] => {
  if (entrypoint === undefined) {
    return [...image.entrypoint, ...image.cmd];
  }
  return entrypoint === "" ? [] : [entrypoint];
};

const checkImageUid = (
  imageName: string,
  user: string,
  expectedUid: number,
): void => {
  const imageUid = Number.parseInt(user.split(":")[0] ?? "", 10);
  // No USER directive in the image, or a non-numeric one (e.g. "agent"):
  // can't compare, skip the check.
  if (Number.isNaN(imageUid) || imageUid === expectedUid) {
    return;
  }
  throw new Error(
    `UID mismatch: image '${imageName}' was built with UID ${imageUid}, ` +
      `but the expected UID is ${expectedUid}. ` +
      `Rebuild the image with 'sandcastle docker build-image', ` +
      `or pass containerUid: ${imageUid} to docker() to match the image.`,
  );
};
