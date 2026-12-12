/**
 * @internal The `<engine> image inspect` that `docker()` and `podman()` run
 * before they start a container, and what its failure means.
 */

import { execFile } from "node:child_process";
import type { ExecFileException } from "node:child_process";
import { promisify } from "node:util";

type Engine = "docker" | "podman";

interface EngineResult {
  /** Why the command failed, or null when it succeeded. */
  readonly error: ExecFileException | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs one engine command. A failure resolves too, with its `error`. */
const runEngine = promisify(
  (
    engine: Engine,
    args: readonly string[],
    done: (neverRejects: null, result: EngineResult) => void,
  ): void => {
    execFile(engine, args, (error, stdout, stderr) => {
      done(null, { error, stdout, stderr });
    });
  },
);

const ENGINE_NAMES = { docker: "Docker", podman: "Podman" } as const;

/**
 * How an engine says it doesn't have an image: Docker's daemon and Podman's
 * Docker-compatible API say the first, Podman's CLI (also when installed as
 * `docker`) the second. Exit codes don't tell: a missing image and an
 * unreachable engine share one.
 */
const NO_SUCH_IMAGE = /no such image|image not known/iu;

/** The error for an engine CLI that isn't there to run, if that's what `error` is. */
export const engineNotInstalled = (
  engine: Engine,
  error: ExecFileException,
): Error | undefined =>
  error.code === "ENOENT"
    ? new Error(
        `Can't run '${engine}': it isn't installed, or isn't on PATH. Install ${ENGINE_NAMES[engine]}, or add it to PATH, and try again.`,
      )
    : undefined;

interface ImageToInspect {
  readonly engine: Engine;
  readonly imageName: string;
  /** The Go template for the output, such as `{{.Config.User}}`. */
  readonly format: string;
  /** The error message when the engine doesn't have the image. */
  readonly notBuilt: string;
}

/** What a failed `<engine> image inspect` should tell the user. */
const inspectError = async (
  { engine, imageName, notBuilt }: ImageToInspect,
  error: ExecFileException,
  stderr: string,
): Promise<Error> => {
  const notInstalled = engineNotInstalled(engine, error);
  if (notInstalled !== undefined) {
    return notInstalled;
  }
  if (NO_SUCH_IMAGE.test(stderr)) {
    return new Error(notBuilt);
  }
  const reason = `'${engine} image inspect ${imageName}' failed: ${stderr.trim() || error.message}`;
  // `<engine> version` fails when the CLI can't reach its engine, whatever the
  // reason and however that version words it.
  const version = await runEngine(engine, ["version"]);
  if (version.error === null) {
    return new Error(reason);
  }
  const name = ENGINE_NAMES[engine];
  return new Error(
    `Can't reach the ${name} engine, so can't check for image '${imageName}'. Is ${name} running? ${reason}`,
  );
};

/**
 * Resolves to what `<engine> image inspect` prints for a local image. Rejects
 * with `notBuilt` only when the engine says it has no such image, and
 * otherwise with what went wrong.
 */
export const inspectImage = async (image: ImageToInspect): Promise<string> => {
  const { error, stdout, stderr } = await runEngine(image.engine, [
    "image",
    "inspect",
    image.imageName,
    "--format",
    image.format,
  ]);
  if (error !== null) {
    throw await inspectError(image, error, stderr);
  }
  return stdout;
};
