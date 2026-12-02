// The I/O of scripts/agent-config.ts: the network, Biome, and reading the
// repo's files and the manifest.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";
import type { AgentConfigSource, Net } from "./agent-config-source.ts";

export const ROOT = path.resolve(import.meta.dirname, "..");
export const MANIFEST = "scripts/agent-config-manifest.json";

export type Manifest = Readonly<Record<string, unknown>>;

export const download = async (url: string): Promise<Uint8Array> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url}: ${response.status} ${response.statusText}`);
  }
  return new Uint8Array(await response.arrayBuffer());
};

const githubToken = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;

export const net: Net = {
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
export const format = async (
  file: string,
  content: string,
): Promise<string> => {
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

export const readIfPresent = async (
  file: string,
): Promise<string | undefined> =>
  readFile(path.join(ROOT, file), "utf8").catch(() => undefined);

export const readManifest = async (): Promise<Manifest> => {
  const parsed: unknown = JSON.parse(
    await readFile(path.join(ROOT, MANIFEST), "utf8"),
  );
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${MANIFEST} is not a JSON object`);
  }
  return Object.fromEntries(Object.entries(parsed));
};

export const entryOf = (
  manifest: Manifest,
  source: AgentConfigSource,
): unknown => {
  const entry = manifest[source.id];
  if (entry === undefined) {
    throw new Error(`${MANIFEST} has no "${source.id}"`);
  }
  return entry;
};
