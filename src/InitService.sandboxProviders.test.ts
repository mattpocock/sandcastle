import { Error as PlatformError, FileSystem } from "@effect/platform";
import { ConfigProvider, Effect, Option } from "effect";
import type { Layer } from "effect";
import { assert, describe, expect, it } from "vitest";
import {
  agentCliWarning,
  getAgent,
  getSandboxProvider,
  listSandboxProviders,
} from "./InitService.js";

describe("Sandbox provider registry", () => {
  it("listSandboxProviders returns docker and podman", () => {
    const providers = listSandboxProviders();
    expect(providers.some((p) => p.name === "docker")).toBe(true);
    expect(providers.some((p) => p.name === "podman")).toBe(true);
  });

  it("getSandboxProvider returns docker entry", () => {
    const provider = getSandboxProvider("docker");
    assert.isDefined(provider);
    expect(provider.image?.containerfileName).toBe("Dockerfile");
    expect(provider.image?.cliNamespace).toBe("docker");
  });

  it("getSandboxProvider returns podman entry", () => {
    const provider = getSandboxProvider("podman");
    assert.isDefined(provider);
    expect(provider.image?.containerfileName).toBe("Containerfile");
    expect(provider.image?.cliNamespace).toBe("podman");
  });

  it("getSandboxProvider returns undefined for unknown provider", () => {
    expect(getSandboxProvider("nonexistent")).toBeUndefined();
  });
});

/** A file's `stat` info: only `type` matters to the agent CLI check. */
const fileInfo: FileSystem.File.Info = {
  type: "File",
  mtime: Option.none(),
  atime: Option.none(),
  birthtime: Option.none(),
  dev: 0,
  ino: Option.none(),
  mode: 0o755,
  nlink: Option.none(),
  uid: Option.none(),
  gid: Option.none(),
  rdev: Option.none(),
  size: FileSystem.Size(0),
  blksize: Option.none(),
  blocks: Option.none(),
};

/**
 * A host with plain dirs and files at `paths` (no symlinks), so a path like
 * `/mnt/c/...` can be on it without touching the real filesystem.
 */
const fakeHost = (
  paths: readonly string[],
): Layer.Layer<FileSystem.FileSystem> => {
  const dirs = new Set(
    paths.flatMap((p) =>
      p.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/") || "/"),
    ),
  );
  const notFound = (path: string) =>
    new PlatformError.SystemError({
      reason: "NotFound",
      module: "FileSystem",
      method: "fake",
      pathOrDescriptor: path,
    });
  const isFile = (path: string): boolean => paths.includes(path);
  return FileSystem.layerNoop({
    exists: (path) => Effect.succeed(isFile(path) || dirs.has(path)),
    realPath: (path) =>
      isFile(path) || dirs.has(path)
        ? Effect.succeed(path)
        : Effect.fail(notFound(path)),
    readLink: (path) => Effect.fail(notFound(path)),
    readDirectory: (path) =>
      Effect.succeed(
        paths
          .filter(
            (p) =>
              p.startsWith(`${path}/`) &&
              !p.slice(path.length + 1).includes("/"),
          )
          .map((p) => p.slice(path.length + 1)),
      ),
    stat: (path) =>
      isFile(path) ? Effect.succeed(fileInfo) : Effect.fail(notFound(path)),
  });
};

describe("agentCliWarning for bwrap()", () => {
  const claudeCode = getAgent("claude-code");
  const bwrap = getSandboxProvider("bwrap");

  const warningWith = (
    path: string,
    files: readonly string[],
  ): Promise<string | undefined> => {
    assert.isDefined(claudeCode);
    assert.isDefined(bwrap);
    return Effect.runPromise(
      agentCliWarning(claudeCode, bwrap).pipe(
        Effect.provide(fakeHost(files)),
        Effect.withConfigProvider(
          ConfigProvider.fromMap(new Map([["PATH", path]])),
        ),
      ),
    );
  };

  // bwrap() hides WSL2's Windows drives and interop, even when PATH names them.
  it.each(["/mnt/c/tools", "/run/WSL/tools"])(
    "warns when the CLI is found only under %s",
    async (dir) => {
      const warning = await warningWith(dir, [`${dir}/claude`]);

      expect(warning).toContain("claude.ai/install.sh");
    },
  );

  it("doesn't warn when an allowed PATH dir also has the CLI", async () => {
    const warning = await warningWith("/mnt/c/tools:/srv/tools", [
      "/mnt/c/tools/claude",
      "/srv/tools/claude",
    ]);

    expect(warning).toBeUndefined();
  });
});
