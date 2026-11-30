import type {
  BindMountSandboxProvider,
  BindMountSandboxProviderConfig,
  IsolatedSandboxProvider,
  IsolatedSandboxProviderConfig,
} from "./SandboxProvider.js";

/**
 * Creates a bind-mount sandbox provider from your own `create` function.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#createbindmountsandboxprovider}
 */
export const createBindMountSandboxProvider = (
  config: BindMountSandboxProviderConfig,
): BindMountSandboxProvider => ({
  tag: "bind-mount",
  name: config.name,
  env: config.env ?? {},
  sandboxHomedir: config.sandboxHomedir,
  create: config.create,
});

/**
 * Creates an isolated sandbox provider from your own `create` function.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#createisolatedsandboxprovider}
 */
export const createIsolatedSandboxProvider = (
  config: IsolatedSandboxProviderConfig,
): IsolatedSandboxProvider => ({
  tag: "isolated",
  name: config.name,
  env: config.env ?? {},
  create: config.create,
});
