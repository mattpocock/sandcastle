/**
 * Docker sandbox provider — wraps DockerLifecycle into a SandboxProvider.
 *
 * Usage:
 *   import { docker } from "sandcastle/sandboxes/docker";
 *   await run({ agent: claudeCode("opus"), sandbox: docker() });
 */

import { execFile, execFileSync } from "node:child_process";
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
} from "../SandboxProvider.js";
import type { MountConfig } from "../MountConfig.js";
import type { SelinuxLabel } from "../mountUtils.js";
import {
  defaultImageName,
  resolveUserMounts,
  processFileMountParents,
} from "../mountUtils.js";
import { registerShutdown } from "../shutdownRegistry.js";

export interface DockerOptions {
  /** Docker image name (default: derived from repo directory name). */
  readonly imageName?: string;
  /**
   * The UID of the `agent` user inside the container image (default: host UID via `process.getuid()`, or 1000).
   *
   * Must match the UID baked into the image at build time. Used as the `--user` flag value
   * and checked against the image's configured UID in the pre-flight diagnostic.
   */
  readonly containerUid?: number;
  /**
   * The GID of the `agent` user inside the container image (default: host GID via `process.getgid()`, or 1000).
   *
   * Must match the GID baked into the image at build time. Used as the `--user` flag value.
   */
  readonly containerGid?: number;
  /**
   * SELinux volume label suffix applied to bind mounts.
   *
   * - `"z"` — shared label (default). No-op on non-SELinux systems.
   * - `"Z"` — private label; only this container can access the mount.
   * - `false` — disable labeling entirely.
   */
  readonly selinuxLabel?: SelinuxLabel;
  /**
   * Additional host directories to bind-mount into the sandbox.
   *
   * Each entry specifies a `hostPath` (tilde-expanded) and `sandboxPath`.
   * If `hostPath` does not exist, sandbox creation fails with a clear error.
   */
  readonly mounts?: readonly MountConfig[];
  /** Environment variables injected by this provider. Merged at launch time with env resolver and agent provider env. */
  readonly env?: Record<string, string>;
  /**
   * Docker network(s) to attach the container to.
   *
   * - `"my-network"` → `--network my-network`
   * - `["net1", "net2"]` → `--network net1 --network net2`
   *
   * When omitted, Docker's default bridge network is used.
   */
  readonly network?: string | readonly string[];
  /**
   * Supplementary groups to add the container user to, via `--group-add`.
   *
   * Accepts group names or numeric GIDs:
   *
   * - `["docker"]` → `--group-add docker`
   * - `[999]` → `--group-add 999`
   * - `["docker", 999]` → `--group-add docker --group-add 999`
   *
   * Useful for granting access to a bind-mounted Docker socket (Docker-outside-of-Docker).
   * When omitted, no `--group-add` flags are added.
   */
  readonly groups?: readonly (string | number)[];
  /**
   * Linux capabilities to drop from the container, via `--cap-drop`.
   *
   * Names are written without the `CAP_` prefix, as `docker run` accepts them,
   * and a misspelt name is a type error:
   *
   * - `["NET_RAW"]` → `--cap-drop NET_RAW` (no raw sockets, so no `ping`)
   * - `["NET_RAW", "MKNOD"]` → `--cap-drop NET_RAW --cap-drop MKNOD`
   * - `["ALL"]` → `--cap-drop ALL` (drop every capability)
   *
   * When omitted, no `--cap-drop` flags are added and the container keeps
   * Docker's default capability set.
   */
  readonly capDrop?: readonly LinuxCapability[];
  /**
   * Host devices to expose to the container, via `--device`.
   *
   * Each entry is a full device spec in `host[:container[:permissions]]` form:
   *
   * - `["/dev/kvm"]` → `--device /dev/kvm`
   * - `["/dev/sda:/dev/xvda:rwm"]` → `--device /dev/sda:/dev/xvda:rwm`
   * - `["/dev/kvm", "/dev/fuse"]` → `--device /dev/kvm --device /dev/fuse`
   *
   * When omitted, no `--device` flags are added.
   */
  readonly devices?: readonly string[];
  /**
   * Maximum number of characters of streamed `exec` output retained per stream
   * (stdout and stderr) when an `onLine` callback is supplied (default: 64KiB).
   *
   * Output is delivered live to `onLine` regardless; this only bounds the tail
   * returned in `ExecResult`, preventing a long-running agent's output from
   * overflowing V8's max string length and crashing the run.
   */
  readonly maxOutputTailChars?: number;
  /**
   * Limit the CPU resources available to the container, via `--cpus`.
   *
   * Maps directly to `docker run --cpus`. Accepts fractional values:
   *
   * - `2` → `--cpus 2` (at most 2 CPUs)
   * - `1.5` → `--cpus 1.5` (at most 1.5 CPUs)
   *
   * When omitted, no `--cpus` flag is added and the container is unconstrained.
   */
  readonly cpus?: number;
  /**
   * Limit the memory available to the container, via `--memory`.
   *
   * Accepts Docker memory strings:
   *
   * - `"2g"` → `--memory 2g --memory-swap 2g`
   * - `"512m"` → `--memory 512m --memory-swap 512m`
   *
   * `--memory-swap` is set to the same value, making this a hard cap with no
   * swap headroom. When omitted, no memory flags are added and the container
   * is unconstrained.
   */
  readonly memory?: string;
  /**
   * Limit the number of processes in the container, via `--pids-limit`.
   *
   * - `256` → `--pids-limit 256`
   *
   * Useful against fork bombs in untrusted workloads. When omitted, no
   * `--pids-limit` flag is added.
   */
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
 * Create a Docker sandbox provider.
 *
 * The returned provider creates Docker containers with bind-mounts
 * for the worktree and git directories.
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
