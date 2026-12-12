import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  defaultImageName as dockerDefaultImageName,
  docker,
} from "@ai-hero/sandcastle/sandboxes/docker";
import {
  defaultImageName as podmanDefaultImageName,
  podman,
} from "@ai-hero/sandcastle/sandboxes/podman";

// What docker() and podman() decide before any engine runs: their identity,
// their env, the mount checks at construction, and the default image name.
// What reaches a real container is in tests/local/ (`npm run test:local`).

describe.each([
  { name: "docker", provider: docker },
  { name: "podman", provider: podman },
] as const)("$name() before any container starts", ({ name, provider }) => {
  let dir = "";
  let file = "";

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(path.join(tmpdir(), "e2e-provider-opts-")));
    file = path.join(dir, "config.json");
    writeFileSync(file, "{}");
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("is a bind-mount provider named after its engine, with no branch strategy", () => {
    const made = provider();

    expect(made.tag).toBe("bind-mount");
    expect(made.name).toBe(name);
    expect(made).not.toHaveProperty("branchStrategy");
  });

  it("exposes the env it was given, or none", () => {
    expect(provider({ env: { MY_VAR: "hello" } }).env).toStrictEqual({
      MY_VAR: "hello",
    });
    expect(provider().env).toStrictEqual({});
  });

  it("accepts mounts from ~, an absolute path or a path relative to cwd (the repo root)", () => {
    const made = provider({
      mounts: [
        { hostPath: "~", sandboxPath: "/mnt/home", readonly: true },
        { hostPath: dir, sandboxPath: "data" },
        { hostPath: "tests", sandboxPath: "/mnt/a" },
        { hostPath: "./tests", sandboxPath: "/mnt/b" },
      ],
    });

    expect(made.tag).toBe("bind-mount");
  });

  it("throws when a mount's hostPath does not exist, absolute or relative", () => {
    expect(() =>
      provider({
        mounts: [
          { hostPath: path.join(dir, "missing"), sandboxPath: "/mnt/cache" },
        ],
      }),
    ).toThrow("Mount hostPath does not exist");
    expect(() =>
      provider({
        mounts: [{ hostPath: "nonexistent_dir_xyz", sandboxPath: "/mnt/data" }],
      }),
    ).toThrow("Mount hostPath does not exist");
  });

  it("throws when a file mount's parent is outside the sandbox home", () => {
    expect(() =>
      provider({
        mounts: [{ hostPath: file, sandboxPath: "/opt/foo/config.json" }],
      }),
    ).toThrow(/outside the sandbox home directory/u);
  });
});

describe.each([
  { entry: "docker", defaultImageName: dockerDefaultImageName },
  { entry: "podman", defaultImageName: podmanDefaultImageName },
] as const)(
  "defaultImageName() from the $entry entry",
  ({ defaultImageName }) => {
    it("names the image after the repo directory, lowercased and sanitised", () => {
      expect(defaultImageName("/home/user/my-repo")).toBe("sandcastle:my-repo");
      expect(defaultImageName("/home/user/My Repo!")).toBe(
        "sandcastle:my-repo-",
      );
      expect(defaultImageName("/home/user/repo/")).toBe("sandcastle:repo");
    });

    it("falls back to 'local' for an empty path", () => {
      expect(defaultImageName("")).toBe("sandcastle:local");
    });
  },
);
