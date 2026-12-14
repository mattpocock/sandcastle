/**
 * A `run` flag Sandcastle sets itself, or has an option for. Every setting
 * has one home, so `runArgs` can't set it too: with the CLI's flag parser, a
 * later scalar flag would silently win over Sandcastle's.
 */
export interface OwnedRunFlag {
  /** Its names, long (`--env`) and short (`-e`). */
  readonly names: readonly string[];
  /** What to do instead, e.g. "use the `env` option". */
  readonly instead: string;
}

/**
 * Short flags that take a value but aren't owned (`-c`, `-h`, `-l`, `-p`):
 * in a combined group such as `-hsandbox`, the rest of the group is their
 * value, not more flags.
 */
const VALUE_SHORT_FLAGS = new Set(["c", "h", "l", "p"]);

/** The flags in `arg` as the CLI reads them: `--a=b` is `--a`, `-dit` is `-d`, `-i`, `-t`. */
const flagsIn = (arg: string, owned: ReadonlySet<string>): string[] => {
  if (arg === "--" || !arg.startsWith("-") || arg === "-") {
    return [];
  }
  if (arg.startsWith("--")) {
    return [arg.split("=", 1)[0] ?? arg];
  }
  const flags: string[] = [];
  for (const letter of arg.slice(1)) {
    const flag = `-${letter}`;
    flags.push(flag);
    if (owned.has(flag) || VALUE_SHORT_FLAGS.has(letter)) {
      break;
    }
  }
  return flags;
};

/** Where the flags came from, for the error: `docker()`'s `runArgs`. */
export interface RunArgsOption {
  /** The provider factory's name, e.g. `docker`. */
  readonly provider: string;
  /** The option's path (default `runArgs`). */
  readonly option?: string;
}

/**
 * Throws when `runArgs` has a flag in `owned`, naming the flag and what to
 * use instead. Reads every argument that starts with `-` as a flag, so a
 * flag's value that looks like an owned flag (`--label -e`) throws too.
 */
export const assertNoOwnedRunFlags = (
  runArgs: readonly string[],
  owned: readonly OwnedRunFlag[],
  where: RunArgsOption,
): void => {
  const { provider, option = "runArgs" } = where;
  const byName = new Map(
    owned.flatMap((flag) => flag.names.map((name) => [name, flag] as const)),
  );
  const names = new Set(byName.keys());
  for (const arg of runArgs) {
    for (const flag of flagsIn(arg, names)) {
      const found = byName.get(flag);
      if (found !== undefined) {
        const inArg = arg === flag ? "" : ` (in \`${arg}\`)`;
        throw new Error(
          `${provider}(): remove \`${flag}\`${inArg} from \`${option}\` and ${found.instead}: Sandcastle sets that flag itself, and each setting has one home.`,
        );
      }
    }
  }
};

/** `options.runArgs` (default none), once `assertNoOwnedRunFlags` passes it. */
export const checkedRunArgs = (
  provider: string,
  options: { readonly runArgs?: readonly string[] } | undefined,
  owned: readonly OwnedRunFlag[],
): readonly string[] => {
  const runArgs = options?.runArgs ?? [];
  assertNoOwnedRunFlags(runArgs, owned, { provider });
  return runArgs;
};

/** The `docker run` flags Sandcastle owns in `docker()`. */
export const DOCKER_OWNED_RUN_FLAGS: readonly OwnedRunFlag[] = [
  { names: ["-e", "--env", "--env-file"], instead: "use the `env` option" },
  { names: ["-v", "--volume", "--mount"], instead: "use the `mounts` option" },
  {
    names: ["-u", "--user"],
    instead: "use the `containerUid` and `containerGid` options",
  },
  { names: ["--network", "--net"], instead: "use the `network` option" },
  { names: ["--group-add"], instead: "use the `groups` option" },
  { names: ["--cap-drop"], instead: "use the `capDrop` option" },
  { names: ["--device"], instead: "use the `devices` option" },
  { names: ["--cpus"], instead: "use the `cpus` option" },
  {
    names: ["-m", "--memory", "--memory-swap"],
    instead: "use the `memory` option",
  },
  { names: ["--pids-limit"], instead: "use the `pidsLimit` option" },
  {
    names: ["-w", "--workdir"],
    instead: "leave the working directory to Sandcastle (the worktree)",
  },
  { names: ["--name"], instead: "leave the container name to Sandcastle" },
  {
    names: [
      "-d",
      "--detach",
      "-i",
      "--interactive",
      "-t",
      "--tty",
      "-a",
      "--attach",
      "--rm",
      "--restart",
    ],
    instead:
      "leave starting and removing the container to Sandcastle (it runs attached, with `--rm`, and goes when your process does)",
  },
];

/** The `podman run` flags Sandcastle owns in `podman()`: Docker's, plus two. */
export const PODMAN_OWNED_RUN_FLAGS: readonly OwnedRunFlag[] = [
  ...DOCKER_OWNED_RUN_FLAGS,
  { names: ["--userns"], instead: "use the `userns` option" },
  {
    names: ["--entrypoint"],
    instead:
      "leave the entrypoint to Sandcastle (it keeps the container running)",
  },
];

/** `runArgs` without any `--entrypoint`, and the value of the last one. */
export interface EntrypointOverride {
  readonly runArgs: readonly string[];
  /** Undefined when `runArgs` sets none; `""` resets it, as in the CLI. */
  readonly entrypoint: string | undefined;
}

/**
 * Takes `--entrypoint X` and `--entrypoint=X` out of `docker()`'s `runArgs`.
 * PID 1 is Sandcastle's, so the entrypoint asked for runs under it instead.
 */
export const takeEntrypoint = (
  runArgs: readonly string[],
): EntrypointOverride => {
  const rest: string[] = [];
  let entrypoint: string | undefined;
  for (let i = 0; i < runArgs.length; i++) {
    const arg = runArgs[i] ?? "";
    if (arg === "--entrypoint") {
      entrypoint = runArgs[i + 1] ?? "";
      i++;
    } else if (arg.startsWith("--entrypoint=")) {
      entrypoint = arg.slice("--entrypoint=".length);
    } else {
      rest.push(arg);
    }
  }
  return { runArgs: rest, entrypoint };
};
