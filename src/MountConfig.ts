/**
 * User-facing mount configuration for bind-mount sandbox providers.
 *
 * Each entry describes a host directory to mount into the sandbox container.
 */

/**
 * A host path to mount into the sandbox.
 *
 * @see {@link https://www.aihero.dev/sandcastle/option-types#mountconfig}
 */
export interface MountConfig {
  /** The path on the host: absolute, starting with `~`, or relative to the current directory. */
  readonly hostPath: string;
  /** The path inside the sandbox: absolute, starting with `~`, or relative to the sandbox's repo directory. */
  readonly sandboxPath: string;
  /** Mounts the path read-only, `false` by default. */
  readonly readonly?: boolean;
}
