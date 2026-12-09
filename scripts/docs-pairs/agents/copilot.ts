import type { AgentData } from "../../docs-pairs-core.ts";

export const copilot: AgentData = {
  id: "copilot",
  name: "GitHub Copilot CLI",
  factory: "copilot",
  model: "claude-sonnet-5.5",
  cli: "the GitHub Copilot CLI",
  install: "npm install -g @github/copilot",
  installStep: "2-install-the-github-copilot-cli",
};
