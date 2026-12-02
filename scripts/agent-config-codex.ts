// The Codex source: `config-schema.json`, attached to every `rust-vX.Y.Z`
// release of openai/codex. It is JSON Schema (draft-07) generated from Codex's
// `ConfigToml` Rust type, and its root has `additionalProperties: false`, so
// the TypeScript it compiles to is strict. The release tag is the CLI version:
// `rust-v0.173.0` is `@openai/codex` 0.173.0.

import { compile } from "json-schema-to-typescript";
import type { JSONSchema } from "json-schema-to-typescript";
import { z } from "zod";
import { SRI_INTEGRITY, integrityOf } from "./agent-config-core.ts";
import type { AgentConfigSource, ResolvedPin } from "./agent-config-source.ts";

const TAG_PREFIX = "rust-v";

const Tag = z.string().regex(/^rust-v\d+\.\d+\.\d+$/u);

const Entry = z.object({
  tag: Tag,
  integrity: z.string().regex(SRI_INTEGRITY),
});

/** What `--latest` reads of GitHub's latest-release response. */
const LatestRelease = z.object({
  tag_name: Tag,
  assets: z.array(
    z.object({ name: z.string(), digest: z.string().nullable().optional() }),
  ),
});

const schemaUrl = (tag: string): string =>
  `https://github.com/openai/codex/releases/download/${tag}/config-schema.json`;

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
      artifactUrl: schemaUrl(tag),
      releaseUrl: `https://github.com/openai/codex/releases/tag/${tag}`,
    };
  },

  // GitHub's latest release is the newest that is neither a draft nor a
  // prerelease; openai/codex marks its alphas as prereleases.
  latest: async (net) => {
    const { tag_name: tag, assets } = LatestRelease.parse(
      await net.json(
        "https://api.github.com/repos/openai/codex/releases/latest",
      ),
    );
    const bytes = await net.bytes(schemaUrl(tag));
    const integrity = integrityOf(bytes, "sha256");
    // GitHub's own `sha256:<hex>` digest of the asset, where it has one.
    const digest = assets.find((a) => a.name === "config-schema.json")?.digest;
    const hex = Buffer.from(integrity.slice("sha256-".length), "base64");
    if (
      typeof digest === "string" &&
      digest !== `sha256:${hex.toString("hex")}`
    ) {
      throw new Error(
        `${schemaUrl(tag)} doesn't match GitHub's digest of it (${digest}).`,
      );
    }
    return { tag, integrity };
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
