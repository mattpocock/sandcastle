// Generates the typed agent configuration (CodexConfig, ...) from the pinned
// upstream sources in scripts/agent-config-manifest.json. Each generated file
// lands in src/generated/, headed with its source, version and CLI version.
// The docs table of those versions in docs/guide/agent-providers.md is
// rewritten from the same run.
//
//   npm run agent-config               regenerate from the manifest
//   npm run agent-config -- --check    fail, naming each file, when what is
//                                      checked in differs from what the pinned
//                                      sources generate (CI)
//   npm run agent-config -- --latest --pr-body <file>
//                                      first move each pin to its agent's
//                                      newest release (the agent-config-refresh
//                                      workflow). A pin moves only when its
//                                      generated type changes; when one does,
//                                      it also writes a changeset and, to
//                                      <file>, a PR body: each version change
//                                      and the top-level keys added and
//                                      removed. Otherwise it writes nothing.
//
// The agent SDKs are never dependencies: each artifact is downloaded into
// memory and checked against the manifest's integrity hash before use.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";
import type { VersionRow } from "./agent-config-core.ts";
import {
  REGENERATE_COMMAND,
  driftedPaths,
  generatedFile,
  sameGeneratedCode,
  verifyIntegrity,
  versionsTable,
  withVersionsTable,
} from "./agent-config-core.ts";
import type { PinChange } from "./agent-config-refresh.ts";
import { topLevelKeys } from "./agent-config-dts.ts";
import {
  keyDiff,
  refreshChangeset,
  refreshPrBody,
} from "./agent-config-refresh.ts";
import type { AgentConfigSource, Net } from "./agent-config-source.ts";
import { SOURCES } from "./agent-config-sources.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const DOCS_PAGE = "docs/guide/agent-providers.md";
const MANIFEST = "scripts/agent-config-manifest.json";
const CHANGESET = ".changeset/refresh-agent-config-types.md";

type Manifest = Readonly<Record<string, unknown>>;

const download = async (url: string): Promise<Uint8Array> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url}: ${response.status} ${response.statusText}`);
  }
  return new Uint8Array(await response.arrayBuffer());
};

const githubToken = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;

const net: Net = {
  json: async (url) => {
    const headers: Record<string, string> = {};
    if (githubToken !== undefined && new URL(url).host === "api.github.com") {
      headers.authorization = `Bearer ${githubToken}`;
    }
    const response = await fetch(url, { headers });
    if (!response.ok) {
      throw new Error(`GET ${url}: ${response.status} ${response.statusText}`);
    }
    const body: unknown = await response.json();
    return body;
  },
  bytes: download,
};

/** Format `content` as Biome would format it at `file`. */
const format = async (file: string, content: string): Promise<string> => {
  const biome = spawn(
    path.join(ROOT, "node_modules", ".bin", "biome"),
    ["format", `--stdin-file-path=${file}`],
    { cwd: ROOT, stdio: ["pipe", "pipe", "inherit"] },
  );
  biome.stdin.end(content);
  const [formatted] = await Promise.all([
    text(biome.stdout),
    once(biome, "close"),
  ]);
  if (biome.exitCode !== 0) {
    throw new Error(
      `biome could not format ${file} (exit ${String(biome.exitCode)})`,
    );
  }
  return formatted;
};

const readIfPresent = async (file: string): Promise<string | undefined> =>
  readFile(path.join(ROOT, file), "utf8").catch(() => undefined);

const readManifest = async (): Promise<Manifest> => {
  const parsed: unknown = JSON.parse(
    await readFile(path.join(ROOT, MANIFEST), "utf8"),
  );
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${MANIFEST} is not a JSON object`);
  }
  return Object.fromEntries(Object.entries(parsed));
};

const entryOf = (manifest: Manifest, source: AgentConfigSource): unknown => {
  const entry = manifest[source.id];
  if (entry === undefined) {
    throw new Error(`${MANIFEST} has no "${source.id}"`);
  }
  return entry;
};

interface Generated {
  readonly file: string;
  readonly content: string;
  readonly row: VersionRow;
}

/** Generate one source's file. */
const generate = async (
  source: AgentConfigSource,
  manifest: Manifest,
): Promise<Generated> => {
  const pin = source.resolve(entryOf(manifest, source));
  const artifact = await download(pin.artifactUrl);
  verifyIntegrity(artifact, pin.integrity, pin.artifactUrl);
  const extracted = await source.extract(artifact, pin);
  const content = await format(
    source.outFile,
    generatedFile(source, pin, extracted),
  );
  return {
    file: source.outFile,
    content,
    row: { source, pin, cliVersion: extracted.cliVersion },
  };
};

/** Every generated file, and the docs page, path to content. */
const generateAll = async (
  manifest: Manifest,
): Promise<{ results: Generated[]; generated: Map<string, string> }> => {
  const results = await Promise.all(
    SOURCES.map(async (s) => generate(s, manifest)),
  );
  const doc = (await readIfPresent(DOCS_PAGE)) ?? "";
  const generated = new Map<string, string>([
    ...results.map(({ file, content }): [string, string] => [file, content]),
    [
      DOCS_PAGE,
      await format(
        DOCS_PAGE,
        withVersionsTable(doc, versionsTable(results.map((r) => r.row))),
      ),
    ],
  ]);
  return { results, generated };
};

const writeAll = async (files: ReadonlyMap<string, string>): Promise<void> => {
  await Promise.all(
    [...files].map(async ([file, content]) =>
      writeFile(path.join(ROOT, file), content),
    ),
  );
  process.stdout.write(`Wrote ${[...files.keys()].join(", ")}\n`);
};

const check = async (manifest: Manifest): Promise<void> => {
  const { generated } = await generateAll(manifest);
  const checkedIn = new Map(
    await Promise.all(
      [...generated.keys()].map(
        async (file): Promise<[string, string | undefined]> => [
          file,
          await readIfPresent(file),
        ],
      ),
    ),
  );
  const drifted = driftedPaths(generated, checkedIn);
  if (drifted.length > 0) {
    process.stderr.write(
      `These differ from what the pinned sources in ${MANIFEST} generate:\n${drifted.map((f) => `  ${f}\n`).join("")}Never edit them by hand. Run \`${REGENERATE_COMMAND}\` and commit the result.\n`,
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write("Generated agent config is up to date.\n");
};

/** Each source's manifest entry moved to its newest release. */
const latestManifest = async (manifest: Manifest): Promise<Manifest> => {
  const moved = await Promise.all(
    SOURCES.map(async (source): Promise<[string, unknown]> => {
      const current = entryOf(manifest, source);
      const newest = await source.latest(net);
      // Same version: keep the entry as it is, hash included.
      const same =
        source.resolve(newest).version === source.resolve(current).version;
      return [source.id, same ? current : newest];
    }),
  );
  return { ...manifest, ...Object.fromEntries(moved) };
};

/**
 * Move every pin to latest, regenerate, and describe what changed. A pin
 * counts as moved only when its generated type changed: one whose new release
 * generates the same type stays where it is, so a release that doesn't touch
 * the config schema writes nothing, and opens no PR.
 */
const refresh = async (manifest: Manifest, prBody: string): Promise<void> => {
  const latest = await latestManifest(manifest);
  const bumped = SOURCES.filter(
    (s) =>
      s.resolve(entryOf(latest, s)).version !==
      s.resolve(entryOf(manifest, s)).version,
  );
  if (bumped.length === 0) {
    process.stdout.write("Every pin is already at its latest release.\n");
    return;
  }
  const old = new Map(
    await Promise.all(
      bumped.map(
        async (s): Promise<[string, string | undefined]> => [
          s.id,
          await readIfPresent(s.outFile),
        ],
      ),
    ),
  );
  const atLatest = await generateAll(latest);
  const moved = bumped.filter((source) => {
    const result = atLatest.results.find((r) => r.row.source === source);
    return (
      result === undefined ||
      !sameGeneratedCode(old.get(source.id), result.content)
    );
  });
  if (moved.length === 0) {
    process.stdout.write(
      `New releases (${bumped.map((s) => s.agent).join(", ")}) generate the same types. Nothing to do.\n`,
    );
    return;
  }
  const next: Manifest = {
    ...manifest,
    ...Object.fromEntries(moved.map((s) => [s.id, entryOf(latest, s)])),
  };
  const { results, generated } =
    moved.length === bumped.length ? atLatest : await generateAll(next);
  const changes = moved.map((source): PinChange => {
    const result = results.find((r) => r.row.source === source);
    if (result === undefined) {
      throw new Error(`no generated file for "${source.id}"`);
    }
    const oldFile = old.get(source.id);
    return {
      source,
      from: source.resolve(entryOf(manifest, source)),
      to: result.row.pin,
      cliVersion: result.row.cliVersion,
      keys: keyDiff(
        oldFile === undefined ? undefined : topLevelKeys(oldFile),
        topLevelKeys(result.content),
      ),
    };
  });
  const versions = results.map(({ row }) => ({
    agent: row.source.agent,
    cliVersion: row.cliVersion,
  }));
  await writeAll(
    new Map([
      ...generated,
      [MANIFEST, await format(MANIFEST, JSON.stringify(next))],
      [CHANGESET, refreshChangeset(changes, versions)],
    ]),
  );
  await writeFile(path.resolve(prBody), refreshPrBody(changes));
  process.stdout.write(`Wrote the PR body to ${prBody}\n`);
};

const main = async (): Promise<void> => {
  const args = process.argv.slice(2);
  const manifest = await readManifest();
  if (args.includes("--check")) {
    await check(manifest);
    return;
  }
  if (args.includes("--latest")) {
    const prBody = args[args.indexOf("--pr-body") + 1];
    if (!args.includes("--pr-body") || prBody === undefined) {
      throw new Error("--latest needs --pr-body <file>");
    }
    await refresh(manifest, prBody);
    return;
  }
  const { generated } = await generateAll(manifest);
  await writeAll(generated);
};

await main();
