// The pure parts of `npm run agent-config -- --latest`, which the scheduled
// agent-config-refresh workflow runs: the top-level keys of a generated type,
// what changed between two pins, and the changeset and PR body that say so.

import ts from "typescript";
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

type Declaration = ts.InterfaceDeclaration | ts.TypeAliasDeclaration;

const isDeclaration = (node: ts.Node): node is Declaration =>
  ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node);

/** Every type name `node` refers to. */
const referencedNames = (node: ts.Node): Set<string> => {
  const names = new Set<string>();
  const visit = (child: ts.Node): void => {
    if (ts.isTypeReferenceNode(child) && ts.isIdentifier(child.typeName)) {
      names.add(child.typeName.text);
    }
    ts.forEachChild(child, visit);
  };
  ts.forEachChild(node, visit);
  return names;
};

const memberNames = (
  members: ts.NodeArray<ts.TypeElement>,
  file: ts.SourceFile,
): string[] =>
  members.flatMap((member) => {
    if (!ts.isPropertySignature(member)) {
      return [];
    }
    const { name } = member;
    return [
      ts.isIdentifier(name) || ts.isStringLiteral(name)
        ? name.text
        : name.getText(file),
    ];
  });

/**
 * The property names of a generated file's root type: the one interface or
 * object type alias no other declaration in the file refers to. Index
 * signatures are not keys. Undefined when there isn't exactly one such root,
 * or it isn't an object type, so a source needs no code of its own for this.
 */
export const topLevelKeys = (code: string): readonly string[] | undefined => {
  const file = ts.createSourceFile(
    "generated.ts",
    code,
    ts.ScriptTarget.Latest,
  );
  const declarations = file.statements.filter(isDeclaration);
  const roots = declarations.filter(
    (candidate) =>
      !declarations.some(
        (other) =>
          other !== candidate &&
          referencedNames(other).has(candidate.name.text),
      ),
  );
  const [root] = roots;
  if (roots.length !== 1 || root === undefined) {
    return undefined;
  }
  if (ts.isInterfaceDeclaration(root)) {
    return memberNames(root.members, file);
  }
  return ts.isTypeLiteralNode(root.type)
    ? memberNames(root.type.members, file)
    : undefined;
};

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
