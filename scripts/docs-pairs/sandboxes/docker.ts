import type { SandboxData } from "../../docs-pairs-core.ts";

export const docker: SandboxData = {
  id: "docker",
  name: "Docker",
  phrase: "with Docker",
  factory: "docker",
  cliFrom: "init-image",
  init: true,
};
