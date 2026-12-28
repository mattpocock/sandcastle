import { FileSystem } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Option } from "effect";
import { developerDirReadRoot } from "../native/seatbeltDeveloperDir.js";

/**
 * The folder to show read-only for the developer dir `/usr/bin/git` and the
 * other xcrun shims run from, found as 0.x's seatbelt() finds it (the
 * `xcode-select` link, else `xcode-select -p`), but never from the
 * sandbox's env: the policy is made before the env is known, and again on
 * reattach without it. A `DEVELOPER_DIR` outside the system folders goes in
 * `toolchainPaths`. Empty when there's no developer dir.
 */
export const hostDeveloperDirRoots = async (): Promise<string[]> =>
  Effect.runPromise(
    FileSystem.FileSystem.pipe(
      Effect.flatMap((fs) => developerDirReadRoot(fs, undefined)),
      Effect.map(Option.toArray),
      Effect.provide(NodeFileSystem.layer),
    ),
  );
