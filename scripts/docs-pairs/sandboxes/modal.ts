import type { SandboxData } from "../../docs-pairs-core.ts";

export const modal: SandboxData = {
  id: "modal",
  name: "Modal",
  phrase: "on Modal",
  factory: "modal",
  cliFrom: "provider-image",
  init: false,
  options: ["timeoutMs: 2 * 60 * 60 * 1000"],
  cliStep: "3-pick-an-image-with-your-agents-cli",
  cliImages: {
    "claude-code": {
      fact: "The image [`modal()`](./sandboxes-modal.md#modal) builds when you pass no `image` ships the `claude` CLI",
    },
  },
};
