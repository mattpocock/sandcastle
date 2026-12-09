import type { SandboxData } from "../../docs-pairs-core.ts";

export const cloudflare: SandboxData = {
  id: "cloudflare",
  name: "Cloudflare Sandboxes",
  phrase: "on Cloudflare Sandboxes",
  factory: "cloudflare",
  cliFrom: "provider-image",
  init: false,
  cliStep: "5-use-the-bridge-images-agent-cli",
  cliImages: {
    "claude-code": {
      fact: "The bridge's image ships the `claude` CLI",
    },
  },
};
