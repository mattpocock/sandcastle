/**
 * A host process that holds a docker() or podman() sandbox open, for the
 * local tests' shutdown checks. Run as a separate Node process (see
 * {@link spawnContainerHolder}): it starts a container from the image given,
 * with `sleep <seconds>` running in it when `seconds` is given (`-` for
 * none), prints its name, and then, by `then`:
 *
 * - `hold` (the default): waits to be signalled. Nothing closes the
 *   sandbox, so only the provider's own defences can remove the container.
 * - `close`: closes the sandbox, then exits.
 * - `exit`: lets the event loop empty, so it exits by itself unless
 *   something the provider started holds it open.
 *
 *   node --import tsx tests/local/helpers/holdContainerSandbox.ts <engine> <image> <dir> [seconds|-] [hold|close|exit]
 */

import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";

const [engine, imageName, dir, seconds = "-", then = "hold"] =
  process.argv.slice(2);
if (
  (engine !== "docker" && engine !== "podman") ||
  imageName === undefined ||
  dir === undefined ||
  (then !== "hold" && then !== "close" && then !== "exit")
) {
  throw new Error(
    "usage: holdContainerSandbox.ts <docker|podman> <image> <workspace dir> [sleep seconds|-] [hold|close|exit]",
  );
}

const provider =
  engine === "docker" ? docker({ imageName }) : podman({ imageName });
if (provider.tag !== "bind-mount") {
  throw new Error(`expected a bind-mount provider, got ${provider.tag}`);
}
const handle = await provider.create({
  worktreePath: dir,
  hostRepoPath: dir,
  mounts: [{ hostPath: dir, sandboxPath: "/home/agent/workspace" }],
  env: {},
});
if (seconds !== "-") {
  void handle.exec(`sleep ${seconds}`);
}
process.stdout.write(`ready ${handle.sandboxId ?? ""}\n`);
if (then === "close") {
  // A close() that fails is the test's to judge, from what it left behind.
  await handle.close().catch(() => undefined);
} else if (then === "hold") {
  // Exit, as a SIGKILLed host would, if the test that started this goes
  // away without killing it.
  process.stdin.on("end", () => process.exit(0));
  process.stdin.resume();
  process.stdout.on("error", () => process.exit(0));
  // Keep the event loop alive until the test signals this process.
  setInterval(() => undefined, 60_000);
}
