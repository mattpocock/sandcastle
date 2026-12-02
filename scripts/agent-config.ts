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
//
// The agent SDKs are never dependencies: each artifact is downloaded into
// memory and checked against the manifest's integrity hash before use.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";
import manifest from "./agent-config-manifest.json" with { type: "json" };
import { claudeCodeSource } from "./agent-config-claude-code.ts";
import { codexSource } from "./agent-config-codex.ts";
import { opencodeSource } from "./agent-config-opencode.ts";
import type { VersionRow } from "./agent-config-core.ts";
import {
  REGENERATE_COMMAND,
  driftedPaths,
  generatedFile,
  verifyIntegrity,
  versionsTable,
  withVersionsTable,
} from "./agent-config-core.ts";
import type { AgentConfigSource } from "./agent-config-source.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const DOCS_PAGE = "docs/guide/agent-providers.md";

/** Every source, in the order the docs table lists them. */
const SOURCES: readonly AgentConfigSource[] = [
  codexSource,
  claudeCodeSource,
  opencodeSource,
];

const download = async (url: string): Promise<Uint8Array> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url}: ${response.status} ${response.statusText}`);
  }
  return new Uint8Array(await response.arrayBuffer());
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

/** Generate one source's file. */
const generate = async (
  source: AgentConfigSource,
): Promise<{ file: string; content: string; row: VersionRow }> => {
  const entry: unknown = Object.entries(manifest).find(
    ([id]) => id === source.id,
  )?.[1];
  if (entry === undefined) {
    throw new Error(`scripts/agent-config-manifest.json has no "${source.id}"`);
  }
  const pin = source.resolve(entry);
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

const main = async (): Promise<void> => {
  const check = process.argv.includes("--check");
  const results = await Promise.all(SOURCES.map(async (s) => generate(s)));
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

  if (!check) {
    await Promise.all(
      [...generated].map(async ([file, content]) =>
        writeFile(path.join(ROOT, file), content),
      ),
    );
    process.stdout.write(`Wrote ${[...generated.keys()].join(", ")}\n`);
    return;
  }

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
      `These differ from what the pinned sources in scripts/agent-config-manifest.json generate:\n${drifted.map((f) => `  ${f}\n`).join("")}Never edit them by hand. Run \`${REGENERATE_COMMAND}\` and commit the result.\n`,
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write("Generated agent config is up to date.\n");
};

await main();
