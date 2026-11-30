// The core of the Reference coverage check (docs-reference-coverage.ts):
// given the names that need an entry and the Reference pages, find the gaps
// both ways.

import { exportsOf } from "./docs-reference-coverage-sources.ts";
import type { CliCommand, Export } from "./docs-reference-coverage-sources.ts";

/** One package.json `exports` entry point and its API Extractor report. */
export interface EntryPoint {
  /** `"."` or `"./sandboxes/docker"`. */
  readonly subpath: string;
  readonly report: string;
}

/** A page in the toc's Reference group. */
export interface ReferencePage {
  readonly slug: string;
  readonly markdown: string;
}

/** Everything that needs a Reference entry, and the Reference pages. */
export interface CoverageInput {
  readonly entryPoints: readonly EntryPoint[];
  readonly referencePages: readonly ReferencePage[];
  readonly cli?: readonly CliCommand[];
  /** Paths like `.sandcastle/.env` and `.sandcastle/logs/`. */
  readonly configDirectory?: readonly string[];
  readonly environmentVariables?: readonly string[];
}

/** What the docs lack, and what they hold that they shouldn't. */
export interface CoverageGaps {
  /**
   * Entry point -> exports with no entry, sorted. Then `cli`,
   * `config-directory` and `environment-variables` -> the commands and flags,
   * files and variables with no entry.
   */
  readonly missing: Readonly<Record<string, readonly string[]>>;
  /** Reference page -> anchors of entries that name nothing, sorted. */
  readonly stale: Readonly<Record<string, readonly string[]>>;
}

/** The anchor the site gives a heading: lower case, punctuation dropped, spaces to `-`. */
export const anchorOf = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s_-]/gu, "")
    .replaceAll(" ", "-");

/**
 * The Reference page a sandbox entry point's entries sit on, named like its
 * API report: `./sandboxes/docker` -> `sandboxes-docker`. The main entry
 * point (`.`) owns every other Reference page.
 */
export const referencePageOf = (subpath: string): string =>
  subpath.slice(2).replaceAll("/", "-");

const unique = (names: readonly string[]): string[] =>
  [...new Set(names)].toSorted((a, b) => a.localeCompare(b, "en"));

/** A heading below a page's `#` title, and the command heading it sits under. */
interface Heading {
  readonly level: number;
  readonly anchor: string;
  readonly command: CliCommand | undefined;
}

/**
 * A page's headings below its `#` title, outside code blocks, each with the
 * CLI command whose heading it sits under: the nearest heading above it, at
 * a higher level, that names a command.
 */
const headingsOf = (
  markdown: string,
  commandsByAnchor: ReadonlyMap<string, CliCommand>,
): Heading[] => {
  const open: Heading[] = [];
  const matches = markdown
    .replaceAll(/^```[\s\S]*?^```/gmu, "")
    .matchAll(/^(?<hashes>#{2,6}) (?<heading>.+)$/gmu);
  return Array.from(matches, ({ groups }) => {
    const level = groups?.hashes?.length ?? 0;
    while ((open.at(-1)?.level ?? 0) >= level) {
      open.pop();
    }
    const command = open
      .map((above) => commandsByAnchor.get(above.anchor))
      .findLast((found) => found !== undefined);
    const heading = { level, anchor: anchorOf(groups?.heading ?? ""), command };
    open.push(heading);
    return heading;
  });
};

/** `sandcastle init --agent`: a flag's name, with its command's. */
const flagName = (command: CliCommand, flag: string): string =>
  `${command.name} ${flag}`;

/** A Reference page's slug, its entry point, and its headings. */
interface Page {
  readonly slug: string;
  readonly entryPoint: string;
  readonly headings: readonly Heading[];
}

/** The pages of the input, each with the entry point that owns it. */
const pagesOf = (
  input: CoverageInput,
  commandsByAnchor: ReadonlyMap<string, CliCommand>,
): Page[] => {
  const owners = new Map(
    input.entryPoints
      .filter(({ subpath }) => subpath !== ".")
      .map(({ subpath }) => [referencePageOf(subpath), subpath]),
  );
  return input.referencePages.map(({ slug, markdown }) => ({
    slug,
    entryPoint: owners.get(slug) ?? ".",
    headings: headingsOf(markdown, commandsByAnchor),
  }));
};

/** Entry point -> its exports with no entry on its pages. */
const missingExports = (
  exportedBy: ReadonlyMap<string, readonly Export[]>,
  pages: readonly Page[],
): [string, string[]][] =>
  [...exportedBy].map(([subpath, exports]) => {
    const entries = new Set(
      pages
        .filter(({ entryPoint }) => entryPoint === subpath)
        .flatMap(({ headings }) => headings.map(({ anchor }) => anchor)),
    );
    return [
      subpath,
      unique(
        exports
          .filter(
            ({ name, deprecated }) =>
              !deprecated && !entries.has(anchorOf(name)),
          )
          .map(({ name }) => name),
      ),
    ];
  });

/** Commands (but groups) with no entry, and flags with none under their command. */
const missingCli = (
  cli: readonly CliCommand[],
  headings: readonly Heading[],
): string[] => {
  const documented = new Set(
    headings.flatMap(({ anchor, command }) => [
      anchor,
      ...(command === undefined ? [] : [flagName(command, anchor)]),
    ]),
  );
  return unique(
    cli.flatMap((command) => [
      ...(command.group === true || documented.has(anchorOf(command.name))
        ? []
        : [command.name]),
      ...command.flags
        .map((flag) => flagName(command, flag))
        .filter((name) => !documented.has(name)),
    ]),
  );
};

/** A record of the entries with any names. */
const nonEmpty = (
  entries: readonly (readonly [string, string[]])[],
): Record<string, string[]> =>
  Object.fromEntries(entries.filter(([, names]) => names.length > 0));

/** Reference page -> anchors of its entries that name nothing. */
const stalePages = (
  pages: readonly Page[],
  known: {
    readonly exportedBy: ReadonlyMap<string, readonly Export[]>;
    readonly commandsByAnchor: ReadonlyMap<string, CliCommand>;
    readonly namedAnchors: ReadonlySet<string>;
  },
): (readonly [string, string[]])[] =>
  pages.map(({ slug, entryPoint, headings }) => {
    const exported = new Set(
      (known.exportedBy.get(entryPoint) ?? []).map(({ name }) =>
        anchorOf(name),
      ),
    );
    const names = ({ anchor, command }: Heading) =>
      exported.has(anchor) ||
      known.commandsByAnchor.has(anchor) ||
      known.namedAnchors.has(anchor) ||
      (command?.flags.includes(anchor) ?? false);
    return [
      slug,
      unique(
        headings
          .filter((heading) => !names(heading))
          .map(({ anchor }) => anchor),
      ),
    ] as const;
  });

/**
 * Every export, CLI command and flag, config directory file and environment
 * variable with no entry, and every entry that names none of them. Exports
 * need an entry on their entry point's pages; the rest may sit on any
 * Reference page. A command's flag needs its entry under the command's
 * heading.
 */
export const findCoverageGaps = (input: CoverageInput): CoverageGaps => {
  const cli = input.cli ?? [];
  const commandsByAnchor = new Map(
    cli.map((command) => [anchorOf(command.name), command]),
  );
  const named = {
    "config-directory": input.configDirectory ?? [],
    "environment-variables": input.environmentVariables ?? [],
  };
  const exportedBy = new Map(
    input.entryPoints.map(({ subpath, report }) => [
      subpath,
      exportsOf(report),
    ]),
  );
  const pages = pagesOf(input, commandsByAnchor);
  const headings = pages.flatMap((page) => page.headings);
  const anchors = new Set(headings.map(({ anchor }) => anchor));

  const missing = [
    ...missingExports(exportedBy, pages),
    ["cli", missingCli(cli, headings)] as const,
    ...Object.entries(named).map(
      ([key, names]) =>
        [
          key,
          unique(names.filter((name) => !anchors.has(anchorOf(name)))),
        ] as const,
    ),
  ];

  const stale = stalePages(pages, {
    exportedBy,
    commandsByAnchor,
    namedAnchors: new Set(
      Object.values(named).flatMap((names) =>
        names.map((name) => anchorOf(name)),
      ),
    ),
  });

  return { missing: nonEmpty(missing), stale: nonEmpty(stale) };
};
