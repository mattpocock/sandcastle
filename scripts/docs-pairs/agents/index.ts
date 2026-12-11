// Every agent provider with a Guide, in the toc's order. One data file each;
// see ../../docs-pairs-core.ts.

import { claudeCode } from "./claude-code.ts";
import { codex } from "./codex.ts";
import { copilot } from "./copilot.ts";
import { cursor } from "./cursor.ts";
import { opencode } from "./opencode.ts";
import { pi } from "./pi.ts";
import { vibe } from "./vibe.ts";

export const agents = [claudeCode, codex, copilot, cursor, opencode, pi, vibe];
