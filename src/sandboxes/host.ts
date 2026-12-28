/**
 * The host provider for Sandcastle: sandboxes that run on
 * this machine, as you, with no isolation. Imported as
 * `@ai-hero/sandcastle/sandboxes/host`. Runs on Linux, macOS and
 * Windows, where it needs no `sh`.
 *
 * @packageDocumentation
 */

export { host } from "./hostProvider.js";
export type { HostCreateOptions, HostOptions } from "./hostProvider.js";
export type { HostNative } from "./hostSandbox.js";
