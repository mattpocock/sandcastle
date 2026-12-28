// The Claude Code source: `interface Settings` in the `sdk.d.ts` of a pinned
// `@anthropic-ai/claude-agent-sdk`. Upstream generates that interface from
// Claude Code's settings JSON schema; it ends in a `[k: string]: unknown`
// index signature, which stays. The SDK's package.json names the matching CLI
// in `claudeCodeVersion` (SDK 0.3.334 is Claude Code 2.1.334).
//
// The artifact is the npm tarball. The interface, plus every declaration in
// `sdk.d.ts` it references, is copied into one file that imports nothing.

import { z } from "zod";
import { extractDeclarations } from "./agent-config-dts.ts";
import {
  npmLatest,
  readTarballFile,
  resolveNpmPin,
} from "./agent-config-npm.ts";
import type { AgentConfigSource } from "./agent-config-source.ts";

const PACKAGE = "@anthropic-ai/claude-agent-sdk";
const TYPES_FILE = "package/sdk.d.ts";

const PackageJson = z.object({ claudeCodeVersion: z.string().min(1) });

/** The upstream interface, and its name in the generated file. */
const UPSTREAM_TYPE = "Settings";
const ROOT_TYPE = "ClaudeCodeSettingsJson";
const ROOT_DOC = `Every key of Claude Code's \`settings.json\`, as an object. Generated from \`interface ${UPSTREAM_TYPE}\` in a pinned \`${PACKAGE}\`, which upstream generates from Claude Code's settings JSON schema. Keeps upstream's \`[k: string]: unknown\` index signature, so a key newer than the generated type still type-checks. The public \`ClaudeCodeConfig\` (\`src/v1/agent/claudeCodeConfig.ts\`) is this minus the keys Sandcastle sets itself.`;

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

export const claudeCodeSource: AgentConfigSource = {
  id: "claudeCode",
  agent: "Claude Code",
  option: "claudeCode({ config })",
  publicType: "ClaudeCodeConfig",
  artifactName: PACKAGE,
  outFile: "src/generated/claudeCodeConfig.ts",

  resolve: (entry: unknown) => resolveNpmPin(PACKAGE, entry),

  extract: async (artifact) => {
    const { claudeCodeVersion } = PackageJson.parse(
      JSON.parse(decode(readTarballFile(artifact, "package/package.json"))),
    );
    const code = extractDeclarations(
      decode(readTarballFile(artifact, TYPES_FILE)),
      {
        fileName: TYPES_FILE,
        root: UPSTREAM_TYPE,
        rootName: ROOT_TYPE,
        rootDoc: ROOT_DOC,
      },
    );
    return { code, cliVersion: claudeCodeVersion };
  },

  latest: async (net) => npmLatest(net, PACKAGE),
};
