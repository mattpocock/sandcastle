// The OpenCode source: `Config` in the `v2` export of `@opencode-ai/sdk`, a
// type generated from the same schema `opencode.ai/config.json` serves. The
// root export's older `Config` lacks current keys such as `shell`,
// `default_agent` and `compaction`. The SDK is published at the version of the
// `opencode-ai` CLI it belongs to, so the package version is the CLI version.
//
// The SDK is never a dependency: its tarball is downloaded and verified, then
// `Config` and every declaration it references are copied out of
// `dist/v2/gen/types.gen.d.ts`, upstream's doc comments included, into one
// file that imports nothing.

import { extractDeclarations } from "./agent-config-dts.ts";
import {
  npmLatest,
  readTarballFile,
  resolveNpmPin,
} from "./agent-config-npm.ts";
import type { AgentConfigSource } from "./agent-config-source.ts";

const PACKAGE = "@opencode-ai/sdk";
const TYPES_FILE = "package/dist/v2/gen/types.gen.d.ts";
const UPSTREAM_ROOT = "Config";
/** The root type's name and doc comment in the generated file. */
const ROOT_TYPE = "OpenCodeConfigJson";
const ROOT_DOC = `Every key of OpenCode's \`opencode.json\`, as an object. Generated from the \`v2\` \`${UPSTREAM_ROOT}\` type of a pinned \`${PACKAGE}\`, the same schema \`opencode.ai/config.json\` serves. Strict at the top level, so an unknown key there is a type error. The public \`OpenCodeConfig\` (\`src/v1/agent/openCodeConfig.ts\`) is this minus the keys Sandcastle sets itself.`;

export const opencodeSource: AgentConfigSource = {
  id: "opencode",
  agent: "OpenCode",
  option: "opencode({ config })",
  publicType: "OpenCodeConfig",
  artifactName: PACKAGE,
  outFile: "src/generated/openCodeConfig.ts",

  resolve: (entry: unknown) => resolveNpmPin(PACKAGE, entry),

  extract: async (artifact, pin) => ({
    code: extractDeclarations(
      new TextDecoder().decode(readTarballFile(artifact, TYPES_FILE)),
      {
        fileName: TYPES_FILE,
        root: UPSTREAM_ROOT,
        rootName: ROOT_TYPE,
        rootDoc: ROOT_DOC,
      },
    ),
    cliVersion: pin.version,
  }),

  latest: async (net) => npmLatest(net, PACKAGE),
};
