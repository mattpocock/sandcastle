/**
 * The Bubblewrap sandbox provider for Sandcastle, for
 * Linux and WSL2. Imported as `@ai-hero/sandcastle/sandboxes/bwrap`.
 * Needs `bwrap` (Bubblewrap) on the host.
 *
 * @packageDocumentation
 */

export { bwrap } from "./bwrapProvider.js";
export type { BwrapCreateOptions, BwrapOptions } from "./bwrapProvider.js";
export type { BwrapNative } from "./bwrapSandbox.js";
