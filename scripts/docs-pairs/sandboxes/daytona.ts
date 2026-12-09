import type { SandboxData } from "../../docs-pairs-core.ts";

export const daytona: SandboxData = {
  id: "daytona",
  name: "Daytona",
  phrase: "on Daytona",
  factory: "daytona",
  cliFrom: "provider-image",
  init: false,
  cliStep: "3-use-the-default-snapshots-agent-cli",
  cliImages: {
    "claude-code": {
      fact: "Daytona's default snapshot ships the `claude` CLI",
    },
  },
};
