// The shape every source of generated agent config types implements. Each
// agent is its own source: it owns its manifest entry, where its artifact
// comes from and how a type is extracted from it. scripts/agent-config.ts
// downloads and verifies the artifact, adds the header, formats the result
// and writes it (or checks it); a source never touches the disk, and reaches
// the network only through the `Net` that `latest` is handed.
//
// To add an agent, write a source next to scripts/agent-config-codex.ts, give
// it an entry in scripts/agent-config-manifest.json and list it in SOURCES in
// scripts/agent-config-sources.ts. The other sources don't change.

/** What a source resolves its manifest entry to. */
export interface ResolvedPin {
  /** The pinned upstream version: a release tag or a package version. */
  readonly version: string;
  /** The artifact to download. */
  readonly artifactUrl: string;
  /** Subresource Integrity of the artifact (`sha256-…` or `sha512-…`). */
  readonly integrity: string;
  /** Human-facing page for this version, linked from the docs. */
  readonly releaseUrl: string;
}

/** What a source extracts from its verified artifact. */
export interface Extracted {
  /** Self-contained TypeScript that imports nothing, before formatting. */
  readonly code: string;
  /** The agent CLI version this type corresponds to. */
  readonly cliVersion: string;
}

/** The network, as `latest` may use it. */
export interface Net {
  /** GET a URL and parse its JSON. Sends `GITHUB_TOKEN` to api.github.com. */
  readonly json: (url: string) => Promise<unknown>;
  /** GET a URL's bytes, e.g. to hash an artifact. */
  readonly bytes: (url: string) => Promise<Uint8Array>;
}

export interface AgentConfigSource {
  /** Its key in scripts/agent-config-manifest.json. */
  readonly id: string;
  /** The agent's name, as the docs and the header print it. */
  readonly agent: string;
  /** The option it types, e.g. `codex({ config })`. */
  readonly option: string;
  /** The public type built on the generated one, e.g. `CodexConfig`. */
  readonly publicType: string;
  /** What the artifact is, for the docs (e.g. `config-schema.json`). */
  readonly artifactName: string;
  /** Repo-relative path of the generated file, under src/generated/. */
  readonly outFile: string;
  /** Validate this source's manifest entry. Throws on a malformed one. */
  readonly resolve: (entry: unknown) => ResolvedPin;
  /** Turn the verified artifact into the generated type. */
  readonly extract: (
    artifact: Uint8Array,
    pin: ResolvedPin,
  ) => Promise<Extracted>;
  /**
   * Find this agent's newest release and return the manifest entry that pins
   * it, with a fresh integrity hash (`resolve` must accept it). Used by
   * `npm run agent-config -- --latest`, which the scheduled refresh runs.
   */
  readonly latest: (net: Net) => Promise<unknown>;
}
