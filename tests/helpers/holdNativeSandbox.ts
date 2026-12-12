/**
 * A host process that holds a sandbox open, for the containment suite's
 * hard-kill probe and the engine providers' signal teardown. Run as a separate
 * Node process (see {@link spawnSandboxHolder}): it opens a sandbox with the
 * named provider (a native one, or `docker()`/`podman()`) in the repo given,
 * starts `sleep <seconds>` in it, prints `ready`, and waits to be killed. Nothing here closes the sandbox, so only the provider's own
 * defences can stop the sleep outliving this process.
 *
 *   node --import tsx tests/helpers/holdNativeSandbox.ts <provider> <repo> <seconds> [head]
 */

import { createSandbox } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
import { NATIVE_PROVIDERS } from "./nativeProviders.js";

const PROVIDERS = [
  ...NATIVE_PROVIDERS,
  { name: "docker()", make: () => docker() },
  { name: "podman()", make: () => podman() },
];

const [providerName, repo, seconds, strategy] = process.argv.slice(2);
const provider = PROVIDERS.find((p) => p.name === providerName);
if (provider === undefined || repo === undefined || seconds === undefined) {
  throw new Error(
    "usage: holdNativeSandbox.ts <provider name> <repo> <sleep seconds> [head]",
  );
}

const sandbox = await createSandbox({
  ...(strategy === "head"
    ? { branchStrategy: { type: "head" } }
    : { branch: "work" }),
  sandbox: provider.make(),
  cwd: repo,
});
void sandbox.exec(`sleep ${seconds}`);
process.stdout.write("ready\n");
// Keep the event loop alive until the test kills this process.
setInterval(() => undefined, 60_000);
