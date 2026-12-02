// Every source of generated agent config types, in the order the docs table
// lists them. To add an agent, write its source and list it here.

import { claudeCodeSource } from "./agent-config-claude-code.ts";
import { codexSource } from "./agent-config-codex.ts";
import { opencodeSource } from "./agent-config-opencode.ts";
import type { AgentConfigSource } from "./agent-config-source.ts";

export const SOURCES: readonly AgentConfigSource[] = [
  codexSource,
  claudeCodeSource,
  opencodeSource,
];
