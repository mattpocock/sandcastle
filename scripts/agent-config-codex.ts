// The Codex source: `config-schema.json`, attached to every `rust-vX.Y.Z`
// release of openai/codex. It is JSON Schema (draft-07) generated from Codex's
// `ConfigToml` Rust type, and its root has `additionalProperties: false`, so
// the TypeScript it compiles to is strict. The release tag is the CLI version:
// `rust-v0.173.0` is `@openai/codex` 0.173.0.

import { compile } from "json-schema-to-typescript";
import type { JSONSchema } from "json-schema-to-typescript";
import { z } from "zod";
import type { AgentConfigSource, ResolvedPin } from "./agent-config-source.ts";

const TAG_PREFIX = "rust-v";

const Entry = z.object({
  tag: z.string().regex(/^rust-v\d+\.\d+\.\d+$/u),
  integrity: z.string().regex(/^sha(?:256|384|512)-/u),
});

/** The root type's name in the generated file. */
const ROOT_TYPE = "CodexConfigToml";

const isSchema = (value: unknown): value is JSONSchema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const codexSource: AgentConfigSource = {
  id: "codex",
  agent: "Codex",
  option: "codex({ config })",
  publicType: "CodexConfig",
  artifactName: "config-schema.json",
  outFile: "src/generated/codexConfig.ts",

  resolve: (entry: unknown): ResolvedPin => {
    const { tag, integrity } = Entry.parse(entry);
    return {
      version: tag,
      integrity,
      artifactUrl: `https://github.com/openai/codex/releases/download/${tag}/config-schema.json`,
      releaseUrl: `https://github.com/openai/codex/releases/tag/${tag}`,
    };
  },

  extract: async (artifact, pin) => {
    const schema: unknown = JSON.parse(new TextDecoder().decode(artifact));
    if (!isSchema(schema)) {
      throw new Error(`${pin.artifactUrl} is not a JSON Schema object`);
    }
    // The root's title names the root type; upstream's is `ConfigToml`.
    const code = await compile({ ...schema, title: ROOT_TYPE }, ROOT_TYPE, {
      bannerComment: "",
      format: false,
      // Where a schema object says nothing about additionalProperties, it
      // allows them, as JSON Schema does. The root says false: strict.
      additionalProperties: true,
    });
    return { code, cliVersion: pin.version.slice(TAG_PREFIX.length) };
  },
};
