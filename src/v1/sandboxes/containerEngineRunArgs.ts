import type { OwnedRunFlag } from "../engine/engineRunArgs.js";
import { assertNoOwnedRunFlags } from "../engine/engineRunArgs.js";

// `create.runArgs` on the v1 docker() and podman(): extra `<engine> run`
// flags, checked against the ones Sandcastle owns there. Nothing of the host
// is mounted, env goes to each command, and Sandcastle sets the name, the
// keep-alive entrypoint and how the container starts and ends. `--init` is
// already set, so passing it again changes nothing.

/** The `run` flags the v1 docker() owns. */
export const DOCKER_OWNED_RUN_FLAGS: readonly OwnedRunFlag[] = [
  {
    names: ["-e", "--env", "--env-file"],
    instead:
      "pass env to `createSandbox` or to each command (it never goes on the container)",
  },
  {
    names: ["-v", "--volume", "--mount", "--device"],
    instead: "leave it out: nothing of the host reaches a v1 sandbox",
  },
  { names: ["-u", "--user"], instead: "use `create.user`" },
  { names: ["--network", "--net"], instead: "use `create.network`" },
  { names: ["--cap-add"], instead: "use `create.capAdd`" },
  { names: ["--cap-drop"], instead: "use `create.capDrop`" },
  { names: ["--label", "-l"], instead: "use `create.labels`" },
  { names: ["--cpus"], instead: "use `create.cpus`" },
  {
    names: ["-m", "--memory", "--memory-swap"],
    instead: "use `create.memory`",
  },
  { names: ["--pids-limit"], instead: "use `create.pidsLimit`" },
  {
    names: ["-w", "--workdir"],
    instead: "leave the working directory to Sandcastle",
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
    ],
    instead:
      "leave starting and removing the container to Sandcastle (it runs detached, with `--rm`)",
  },
  {
    names: ["--entrypoint"],
    instead:
      "leave the entrypoint to Sandcastle (it's the keep-alive that ends the container at its kill time)",
  },
];

/** The `run` flags the v1 podman() owns: Docker's, plus `--userns`. */
export const PODMAN_OWNED_RUN_FLAGS: readonly OwnedRunFlag[] = [
  ...DOCKER_OWNED_RUN_FLAGS,
  { names: ["--userns"], instead: "use `create.userns`" },
];

/** `create.runArgs` (default none). Throws, naming what to use instead, on a flag Sandcastle owns. */
export const checkedCreateRunArgs = (
  provider: string,
  create: { readonly runArgs?: readonly string[] } | undefined,
  owned: readonly OwnedRunFlag[],
): readonly string[] => {
  const runArgs = create?.runArgs ?? [];
  assertNoOwnedRunFlags(runArgs, owned, { provider, option: "create.runArgs" });
  return runArgs;
};
