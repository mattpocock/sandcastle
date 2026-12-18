/**
 * Native sandbox providers: bind-mount sandbox providers that contain the
 * agent with the host OS's own process sandbox (Bubblewrap, Seatbelt) instead
 * of a container. They share the "bind-mount" tag, so core knows them by a
 * mark set when the provider is constructed.
 */

import type { SandboxProvider } from "./SandboxProvider.js";

const nativeProviders = new WeakSet<SandboxProvider>();

/** Marks `provider` as a native sandbox provider, and returns it. */
export const markNativeSandboxProvider = <P extends SandboxProvider>(
  provider: P,
): P => {
  nativeProviders.add(provider);
  return provider;
};

/** Whether `provider` is a native sandbox provider, whose mounts sit at their host paths. */
export const isNativeSandboxProvider = (provider: SandboxProvider): boolean =>
  nativeProviders.has(provider);
