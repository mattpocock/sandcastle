import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle/v1";
import { docker } from "@ai-hero/sandcastle/v1/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/v1/sandboxes/podman";
import type { FakeDocker } from "./helpers/fakeDocker.js";
import { installFakeDocker } from "./helpers/fakeDocker.js";

// The v1 docker({ create: { runArgs } }) and podman({ create: { runArgs } })
// pass extra flags to `<engine> run`, after Sandcastle's own and just before
// the image. A flag Sandcastle owns throws when the provider is made. The
// tests that start a sandbox run against the fake engine CLI
// (tests/helpers/fakeDockerCli.ts), which needs POSIX, so they skip on
// Windows.

const IMAGE = "sandcastle-test:node";

/** Each form of each flag both providers own, and the flag the error names. */
const SHARED_OWNED: readonly (readonly [readonly string[], string])[] = [
  [["-e", "A=1"], "`-e`"],
  [["--env=A=1"], "`--env`"],
  [["-eA=1"], "`-e`"],
  [["--env-file", "a.env"], "`--env-file`"],
  [["-v", "/a:/b"], "`-v`"],
  [["--volume=/a:/b"], "`--volume`"],
  [["--mount", "type=bind,src=/a,dst=/b"], "`--mount`"],
  [["--device=/dev/kvm"], "`--device`"],
  [["-u0"], "`-u`"],
  [["--user", "0"], "`--user`"],
  [["--network=host"], "`--network`"],
  [["--net", "host"], "`--net`"],
  [["--cap-add=SYS_ADMIN"], "`--cap-add`"],
  [["--cap-drop", "ALL"], "`--cap-drop`"],
  [["--label", "a=b"], "`--label`"],
  [["-la=b"], "`-l`"],
  [["--cpus=2"], "`--cpus`"],
  [["-m2g"], "`-m`"],
  [["--memory", "2g"], "`--memory`"],
  [["--memory-swap=4g"], "`--memory-swap`"],
  [["--pids-limit", "64"], "`--pids-limit`"],
  [["-w", "/"], "`-w`"],
  [["--workdir=/"], "`--workdir`"],
  [["--name=mine"], "`--name`"],
  [["-d"], "`-d`"],
  [["--detach"], "`--detach`"],
  [["-it"], "`-i`"],
  [["--tty"], "`--tty`"],
  [["-a", "stdout"], "`-a`"],
  [["--rm"], "`--rm`"],
  [["--entrypoint", "bash"], "`--entrypoint`"],
  [["--entrypoint=bash"], "`--entrypoint`"],
];

const PODMAN_OWNED: readonly (readonly [readonly string[], string])[] = [
  [["--userns", "host"], "`--userns`"],
  [["--userns=host"], "`--userns`"],
];

describe.each([
  { engine: "docker", provider: docker, owned: SHARED_OWNED },
  {
    engine: "podman",
    provider: podman,
    owned: [...SHARED_OWNED, ...PODMAN_OWNED],
  },
] as const)(
  "$engine({ create: { runArgs } }) (v1) owned flags",
  ({ engine, provider, owned }) => {
    it.each(owned)("throws on %j, naming %s", (runArgs, flag) => {
      expect(() => provider({ image: IMAGE, create: { runArgs } })).toThrow(
        `${engine}(): remove ${flag}`,
      );
    });

    it("names the setting to use instead", () => {
      expect(() =>
        provider({ image: IMAGE, create: { runArgs: ["--memory=2g"] } }),
      ).toThrow(
        `${engine}(): remove \`--memory\` (in \`--memory=2g\`) from \`create.runArgs\` and use \`create.memory\``,
      );
    });
  },
);

describe("podman-only owned flags (v1)", () => {
  it.each(PODMAN_OWNED)("docker() allows %j", (runArgs) => {
    expect(() => docker({ image: IMAGE, create: { runArgs } })).not.toThrow();
  });
});

describe.skipIf(process.platform === "win32").each([
  { engine: "docker", provider: docker },
  { engine: "podman", provider: podman },
] as const)("$engine({ create: { runArgs } }) (v1)", ({ engine, provider }) => {
  let fake: FakeDocker;

  beforeEach(async () => {
    fake = await installFakeDocker(engine);
  });

  afterEach(async () => {
    await fake.cleanup();
  });

  it("passes allowed flags through in order, after Sandcastle's own and just before the image", async () => {
    const extra = [
      "--security-opt",
      "no-new-privileges",
      "--init",
      "--privileged",
      "--group-add=0",
      "-hsandbox",
      "-P",
    ];

    await using _sandbox = await createSandbox({
      provider: provider({
        image: IMAGE,
        create: { capDrop: ["ALL"], runArgs: extra },
      }),
    });

    const run = await fake.lastRun();
    const image = run.indexOf(IMAGE);
    expect(run.slice(image - extra.length - 2, image)).toStrictEqual([
      "--entrypoint",
      "sh",
      ...extra,
    ]);
    expect(run.indexOf("--cap-drop")).toBeLessThan(image - extra.length);
  });

  it("adds nothing before the image when runArgs is omitted", async () => {
    await using _sandbox = await createSandbox({
      provider: provider({ image: IMAGE }),
    });

    const run = await fake.lastRun();
    expect(run.slice(run.indexOf(IMAGE) - 2, run.indexOf(IMAGE))).toStrictEqual(
      ["--entrypoint", "sh"],
    );
  });
});
