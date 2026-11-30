import type { AgentData } from "../../docs-pairs-core.ts";

export const codex: AgentData = {
  id: "codex",
  name: "Codex",
  factory: "codex",
  model: "gpt-5.4",
  cli: "the Codex CLI",
  install: "npm install -g @openai/codex",
  installStep: "2-install-the-codex-cli",
  unguarded: {
    option: "approvalsReviewer",
    options: '{ approvalsReviewer: "auto_review" }',
    step: "4-set-the-options-you-need",
  },
};
