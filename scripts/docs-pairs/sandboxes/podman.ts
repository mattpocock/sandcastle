import type { SandboxData } from "../../docs-pairs-core.ts";

export const podman: SandboxData = {
  id: "podman",
  name: "Podman",
  phrase: "with Podman",
  factory: "podman",
  cliFrom: "init-image",
  init: true,
};
