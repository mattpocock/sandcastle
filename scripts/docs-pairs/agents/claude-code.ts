import type { AgentData } from "../../docs-pairs-core.ts";

export const claudeCode: AgentData = {
  id: "claude-code",
  name: "Claude Code",
  factory: "claudeCode",
  model: "opus",
  cli: "the `claude` CLI",
  install: "curl -fsSL https://claude.ai/install.sh | bash",
  installStep: "2-install-the-claude-code-cli",
  unguardedHostOption: {
    option: "permissionMode",
    value: '"auto"',
    step: "4-set-the-options-you-need",
  },
};
