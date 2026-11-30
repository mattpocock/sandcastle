import type { SandboxData } from "../../docs-pairs-core.ts";

export const e2b: SandboxData = {
  id: "e2b",
  name: "E2B",
  phrase: "on E2B",
  factory: "e2b",
  cliFrom: "provider-image",
  init: false,
  options: ["timeoutMs: 60 * 60 * 1000"],
  cliStep: "3-pick-a-template-with-your-agents-cli",
  cliImages: {
    "claude-code": {
      option: 'template: "claude"',
      fact: 'E2B\'s `"claude"` template ships the `claude` CLI',
    },
    codex: {
      option: 'template: "codex"',
      fact: 'E2B\'s `"codex"` template ships the Codex CLI',
    },
  },
};
