import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Engine } from "./engines.js";

/**
 * tsx's loader as a file URL, and the tests' tsconfig, whose `paths` point
 * the package names at src: the holder loads Sandcastle the way these tests
 * do, without a build.
 */
const TSX_LOADER = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx"),
).href;
const TESTS_TSCONFIG = path.join(
  import.meta.dirname,
  "..",
  "..",
  "tsconfig.json",
);
/** A script handed to a subprocess, not an import. */
const HOLDER = path.join(import.meta.dirname, "holdContainerSandbox.ts");

/** A holder process and the container it holds open. */
export interface ContainerHolder {
  readonly process: ChildProcess;
  readonly containerName: string;
}

/** The sandbox a holder opens. */
export interface HeldSandbox {
  readonly image: string;
  /** The host workspace it mounts. */
  readonly dir: string;
  /** When given, the holder starts `sleep <sleepSeconds>` in the sandbox. */
  readonly sleepSeconds?: string;
  /** What the holder does once ready, `hold` by default: see holdContainerSandbox.ts. */
  readonly afterReady?: "hold" | "close" | "exit";
}

/** A holder process, and what it prints after `ready ` once it is. */
export interface Holder {
  readonly process: ChildProcess;
  readonly ready: Promise<string>;
}

/**
 * Starts `script` (a .ts file) in a separate Node process that loads
 * Sandcastle the way these tests do. It is ready when it prints
 * `ready <word>`; it exits when its stdin closes, so it can't outlive this
 * process.
 */
export const spawnHolder = (
  script: string,
  args: readonly string[],
): Holder => {
  const holder = spawn(
    process.execPath,
    ["--import", TSX_LOADER, script, ...args],
    {
      env: { ...process.env, TSX_TSCONFIG_PATH: TESTS_TSCONFIG },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  let output = "";
  holder.stdout.setEncoding("utf8");
  holder.stderr.setEncoding("utf8");
  holder.stderr.on("data", (chunk: string) => {
    output += chunk;
  });
  const exited = once(holder, "exit").then((): never => {
    throw new Error(`The holder exited early:\n${output}`);
  });
  const ready = (async (): Promise<string> => {
    for await (const chunk of holder.stdout) {
      output += String(chunk);
      const word = /ready (?<word>\S+)/u.exec(output)?.groups?.["word"];
      if (word !== undefined) {
        return word;
      }
    }
    throw new Error(`The holder never got ready:\n${output}`);
  })();
  const settled = Promise.race([ready, exited]);
  // A holder killed before it's ready is a test's business, not a crash.
  settled.catch(() => undefined);
  return { process: holder, ready: settled };
};

/**
 * Starts a separate Node process (holdContainerSandbox.ts) that opens the
 * sandbox. Its `ready` resolves with the container's name once it is up.
 */
export const startContainerHolder = (
  engine: Engine,
  { image, dir, sleepSeconds = "-", afterReady = "hold" }: HeldSandbox,
): Holder =>
  spawnHolder(HOLDER, [engine, image, dir, sleepSeconds, afterReady]);

/**
 * Starts a separate Node process (holdContainerSandbox.ts) that opens the
 * sandbox, and resolves with its container's name once the container is up.
 * Nothing in that process closes the sandbox.
 */
export const spawnContainerHolder = async (
  engine: Engine,
  sandbox: HeldSandbox,
): Promise<ContainerHolder> => {
  const holder = startContainerHolder(engine, sandbox);
  return { process: holder.process, containerName: await holder.ready };
};
