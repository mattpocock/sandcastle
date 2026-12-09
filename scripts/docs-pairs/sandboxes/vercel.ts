import type { SandboxData } from "../../docs-pairs-core.ts";

export const vercel: SandboxData = {
  id: "vercel",
  name: "Vercel Sandbox",
  phrase: "on Vercel Sandbox",
  factory: "vercel",
  cliFrom: "provider-image",
  init: false,
  options: ["timeout: 45 * 60 * 1000"],
  cliStep: "3-use-the-default-images-agent-cli",
  cliImages: {
    "claude-code": {
      fact: "Vercel's default image ships the `claude` CLI",
    },
  },
};
