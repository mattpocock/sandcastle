// The pure parts of `npm run agent-config -- --latest`, which the scheduled
// agent-config-refresh workflow runs: what changed between two pins, and the
// changeset and PR body that say so.

import type { Generated } from "./agent-config-core.ts";
import { topLevelKeys } from "./agent-config-dts.ts";
import type { AgentConfigSource, ResolvedPin } from "./agent-config-source.ts";

/** The top-level keys a pin change added to and removed from its type. */
export interface KeyDiff {
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/** One source whose pin `--latest` moved. */
export interface PinChange {
  readonly source: Pick<AgentConfigSource, "agent" | "publicType">;
  readonly from: Pick<ResolvedPin, "version" | "releaseUrl">;
  readonly to: Pick<ResolvedPin, "version" | "releaseUrl">;
  /** The CLI version the new pin corresponds to. */
  readonly cliVersion: string;
  /** Undefined when either generated file's root type couldn't be read. */
  readonly keys: KeyDiff | undefined;
}

/** Every source's agent and CLI version after the refresh. */
export interface AgentVersion {
  readonly agent: string;
  readonly cliVersion: string;
}

const sorted = (keys: Iterable<string>): string[] =>
  [...keys].toSorted((a, b) => a.localeCompare(b));

/** The keys `after` has and `before` lacks, and the other way round. */
export const keyDiff = (
  before: readonly string[] | undefined,
  after: readonly string[] | undefined,
): KeyDiff | undefined => {
  if (before === undefined || after === undefined) {
    return undefined;
  }
  const old = new Set(before);
  const fresh = new Set(after);
  return {
    added: sorted(after.filter((k) => !old.has(k))),
    removed: sorted(before.filter((k) => !fresh.has(k))),
  };
};

/**
 * How `source`'s pin moved from `from` to what `results` generated, with the
 * top-level keys added and removed since `oldFile`.
 */
export const pinChange = ({
  source,
  from,
  results,
  oldFile,
}: {
  readonly source: AgentConfigSource;
  readonly from: ResolvedPin;
  readonly results: readonly Generated[];
  readonly oldFile: string | undefined;
}): PinChange => {
  const result = results.find((r) => r.row.source === source);
  if (result === undefined) {
    throw new Error(`no generated file for "${source.id}"`);
  }
  return {
    source,
    from,
    to: result.row.pin,
    cliVersion: result.row.cliVersion,
    keys: keyDiff(
      oldFile === undefined ? undefined : topLevelKeys(oldFile),
      topLevelKeys(result.content),
    ),
  };
};

/** `a`, `a and b`, `a, b and c`. */
const prose = (items: readonly string[]): string =>
  items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;

const code = (keys: readonly string[]): string[] => keys.map((k) => `\`${k}\``);

const keySentence = ({ source, keys }: PinChange): string | undefined => {
  if (keys === undefined) {
    return undefined;
  }
  const parts = [
    keys.added.length > 0 ? `gains ${prose(code(keys.added))}` : undefined,
    keys.removed.length > 0 ? `loses ${prose(code(keys.removed))}` : undefined,
  ].filter((part) => part !== undefined);
  return parts.length === 0
    ? undefined
    : `\`${source.publicType}\` ${parts.join(", and ")}.`;
};

/** The minor changeset the refresh PR carries. */
export const refreshChangeset = (
  changes: readonly PinChange[],
  versions: readonly AgentVersion[],
): string =>
  [
    "---",
    '"@ai-hero/sandcastle": minor',
    "---",
    "",
    [
      `Refresh the generated agent config types to ${prose(versions.map((v) => `${v.agent} ${v.cliVersion}`))}.`,
      ...changes.flatMap((change) => keySentence(change) ?? []),
    ].join(" "),
    "",
  ].join("\n");

const keySection = ({ source, keys }: PinChange): string[] => {
  const heading = `### ${source.agent} (\`${source.publicType}\`)`;
  if (keys === undefined) {
    return [
      heading,
      "",
      "The generator couldn't list this type's top-level keys (its generated file has no single root type). Compare the generated file by hand.",
    ];
  }
  if (keys.added.length === 0 && keys.removed.length === 0) {
    return [heading, "", "No top-level keys added or removed."];
  }
  return [
    heading,
    "",
    `- **Added:** ${keys.added.length > 0 ? code(keys.added).join(", ") : "none"}`,
    `- **Removed:** ${keys.removed.length > 0 ? code(keys.removed).join(", ") : "none"}`,
  ];
};

/** The refresh PR's body: each pin change, its release links, and its keys. */
export const refreshPrBody = (changes: readonly PinChange[]): string =>
  [
    "Moves the pins in `scripts/agent-config-manifest.json` to each agent's latest release and regenerates `src/generated/`, the docs' version table, the API report and a changeset. Opened by the agent-config-refresh workflow (`npm run agent-config -- --latest`); review it like any type change.",
    "",
    "| Agent | From | To | CLI version |",
    "| --- | --- | --- | --- |",
    ...changes.map(
      ({ source, from, to, cliVersion }) =>
        `| ${source.agent} | [${from.version}](${from.releaseUrl}) | [${to.version}](${to.releaseUrl}) | ${cliVersion} |`,
    ),
    "",
    "## Top-level keys",
    "",
    ...changes.flatMap((change) => [...keySection(change), ""]),
  ].join("\n");
