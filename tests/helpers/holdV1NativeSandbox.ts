/**
 * A host process that opens a v1 local sandbox (bwrap() or seatbelt()),
 * starts `sleep <seconds>` in it, prints the sandbox's id as one JSON line,
 * and waits to be killed. Nothing here closes the sandbox or ends the exec,
 * so only the provider's own defences stop the sleep outliving this process.
 * Run as a separate Node process (see {@link spawnV1NativeHolder}).
 *
 *   node --import tsx tests/helpers/holdV1NativeSandbox.ts <bwrap|seatbelt> <seconds>
 */

import { createSandbox } from "@ai-hero/sandcastle/v1";
import { bwrap } from "@ai-hero/sandcastle/v1/sandboxes/bwrap";
import { seatbelt } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";

const [provider, seconds] = process.argv.slice(2);
if (seconds === undefined) {
  throw new Error("usage: holdV1NativeSandbox.ts <bwrap|seatbelt> <seconds>");
}

const sandbox = await createSandbox({
  provider: provider === "seatbelt" ? seatbelt() : bwrap(),
});
void sandbox.exec({ command: `sleep ${seconds}`, allowFailure: true });
process.stdout.write(`${JSON.stringify({ sandboxId: sandbox.sandboxId })}\n`);
// Keep the event loop alive until the test kills this process.
setInterval(() => undefined, 60_000);
