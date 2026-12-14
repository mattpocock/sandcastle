import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle";
import type { SandboxProvider } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
import { setUpFakeEngine } from "./helpers/fakeEngine.js";
import type { FakeEngineWorld } from "./helpers/fakeEngine.js";

// docker({ runArgs }) and podman({ runArgs }) pass extra flags to
// `<engine> run`, after Sandcastle's own and before the image. A flag
// Sandcastle owns throws when the provider is made. No real engine runs here:
// a fake `docker`/`podman` on PATH (tests/helpers/fakeEngine.ts) records the
// arguments of each `run`. The fake is a POSIX shell script, so the tests
// that start a sandbox don't run on Windows.

const IMAGE = "sandcastle-run-args-test";

/** Each form of each flag both providers own, and the option the error names. */
const SHARED_OWNED: readonly (readonly [readonly string[], string])[] = [
  [["-e", "A=1"], "`-e`"],
  [["--env", "A=1"], "`--env`"],
  [["--env=A=1"], "`--env`"],
  [["-eA=1"], "`-e`"],
  [["--env-file", "a.env"], "`--env-file`"],
  [["--env-file=a.env"], "`--env-file`"],
  [["-v", "/a:/b"], "`-v`"],
  [["-v/a:/b"], "`-v`"],
  [["--volume=/a:/b"], "`--volume`"],
  [["--mount", "type=bind,src=/a,dst=/b"], "`--mount`"],
  [["-u", "0"], "`-u`"],
  [["-u0"], "`-u`"],
  [["--user=0:0"], "`--user`"],
  [["--network", "host"], "`--network`"],
  [["--network=host"], "`--network`"],
  [["--net=host"], "`--net`"],
  [["--group-add", "0"], "`--group-add`"],
  [["--cap-drop=ALL"], "`--cap-drop`"],
  [["--device", "/dev/kvm"], "`--device`"],
  [["--cpus=2"], "`--cpus`"],
  [["-m", "2g"], "`-m`"],
  [["-m2g"], "`-m`"],
  [["--memory=2g"], "`--memory`"],
  [["--memory-swap", "4g"], "`--memory-swap`"],
  [["--pids-limit=64"], "`--pids-limit`"],
  [["-w", "/"], "`-w`"],
  [["--workdir=/"], "`--workdir`"],
  [["--name", "mine"], "`--name`"],
  [["--name=mine"], "`--name`"],
  [["-d"], "`-d`"],
  [["--detach"], "`--detach`"],
  [["-i"], "`-i`"],
  [["--interactive"], "`--interactive`"],
  [["-t"], "`-t`"],
  [["--tty"], "`--tty`"],
  [["-a", "stdout"], "`-a`"],
  [["--attach=stdout"], "`--attach`"],
  [["--rm"], "`--rm`"],
  [["--restart", "always"], "`--restart`"],
  [["--restart=on-failure"], "`--restart`"],
  [["-it"], "`-i`"],
  [["-Pd"], "`-d`"],
  [["--init", "-e", "A=1"], "`-e`"],
];

const PODMAN_OWNED: readonly (readonly [readonly string[], string])[] = [
  [["--userns", "host"], "`--userns`"],
  [["--userns=host"], "`--userns`"],
  [["--entrypoint", "sh"], "`--entrypoint`"],
  [["--entrypoint=sh"], "`--entrypoint`"],
];

describe.each([
  { engine: "docker", provider: docker, owned: SHARED_OWNED },
  {
    engine: "podman",
    provider: podman,
    owned: [...SHARED_OWNED, ...PODMAN_OWNED],
  },
] as const)(
  "$engine({ runArgs }) owned flags",
  ({ engine, provider, owned }) => {
    it.each(owned)("throws on %j, naming %s", (runArgs, flag) => {
      expect(() => provider({ runArgs })).toThrow(
        `${engine}(): remove ${flag}`,
      );
    });

    it("names the option to use instead", () => {
      expect(() => provider({ runArgs: ["--memory=2g"] })).toThrow(
        `${engine}(): remove \`--memory\` (in \`--memory=2g\`) from \`runArgs\` and use the \`memory\` option`,
      );
      expect(() => provider({ runArgs: ["-e", "A=1"] })).toThrow(
        "use the `env` option",
      );
    });
  },
);

describe("podman-only owned flags", () => {
  it.each(PODMAN_OWNED)("docker() allows %j", (runArgs) => {
    expect(() => docker({ runArgs })).not.toThrow();
  });
});

describe.skipIf(process.platform === "win32").each([
  // The last flag each provider sets before the image, with no options.
  { engine: "docker", provider: docker, lastOwnFlag: "--entrypoint" },
  { engine: "podman", provider: podman, lastOwnFlag: "--entrypoint" },
] as const)("$engine({ runArgs })", ({ engine, provider, lastOwnFlag }) => {
  let world: FakeEngineWorld;

  beforeEach(() => {
    world = setUpFakeEngine(engine, "e2e-runargs-");
  });

  afterEach(() => {
    world.cleanup();
  });

  /** The arguments of `<engine> run` when a sandbox starts on `sandbox`. */
  const runArgsOf = async (sandbox: SandboxProvider): Promise<string[]> => {
    const handle = await createSandbox({
      branch: "w",
      cwd: world.repo,
      sandbox,
    });
    await handle.close();
    return world.runArgs();
  };

  it("passes allowed flags through in order, after Sandcastle's own and just before the image", async () => {
    const extra = [
      "--security-opt",
      "no-new-privileges",
      "--init",
      "--privileged",
      "--label=team=a",
      "-hsandbox",
      "-P",
    ];

    const args = await runArgsOf(
      provider({ imageName: IMAGE, capDrop: ["ALL"], runArgs: extra }),
    );

    const image = args.indexOf(IMAGE);
    expect(args.slice(image - extra.length, image)).toStrictEqual(extra);
    expect(args.indexOf("--cap-drop")).toBeLessThan(image - extra.length);
  }, 30_000);

  it("adds nothing before the image when runArgs is omitted", async () => {
    const args = await runArgsOf(provider({ imageName: IMAGE }));

    expect(args[args.indexOf(IMAGE) - 2]).toBe(lastOwnFlag);
  }, 30_000);
});

// PID 1 is Sandcastle's, so the container goes with the host process: an
// `--entrypoint` in docker()'s runArgs runs under it, after the image.
describe.skipIf(process.platform === "win32")(
  "docker({ runArgs }) with --entrypoint",
  () => {
    let world: FakeEngineWorld;

    beforeEach(() => {
      world = setUpFakeEngine("docker", "e2e-runargs-entrypoint-");
    });

    afterEach(() => {
      world.cleanup();
    });

    it.each([
      [["--entrypoint", "/start.sh"]],
      [["--entrypoint=/start.sh"]],
      [["--entrypoint=/ignored.sh", "--init", "--entrypoint", "/start.sh"]],
    ])(
      "runs the last one from %j as PID 1's child",
      async (runArgs) => {
        const handle = await createSandbox({
          branch: "w",
          cwd: world.repo,
          sandbox: docker({ imageName: IMAGE, runArgs }),
        });
        await handle.close();

        const args = world.runArgs();
        const image = args.indexOf(IMAGE);
        expect(
          args.filter((arg) => arg.startsWith("--entrypoint")),
        ).toStrictEqual(["--entrypoint"]);
        expect(args[args.indexOf("--entrypoint") + 1]).toBe("sh");
        expect(args[image + 1]).toBe("-c");
        // The fake logs one argument per line, and the script has several.
        expect(args.slice(-2)).toStrictEqual(["sh", "/start.sh"]);
      },
      30_000,
    );
  },
);
