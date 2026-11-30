// The Reference coverage check, both ways: every public export has an entry,
// and every entry names a public export. Exports come from the API reports
// under api-report/ (kept current by `npm run api:report -- --check`);
// deprecated ones need no entry. An entry is a heading on a page in the toc's
// Reference group whose anchor is the export's name. Each sandbox entry point
// has its own Reference page, so two entry points can export one name.
//
// Today's gaps are allowlisted in docs-reference-coverage-allowlist.json. The
// test in docs-reference-coverage.test.ts fails on a gap the allowlist lacks,
// and on a name it holds that is no longer a gap, so the list only shrinks.
//
//   npm run docs:coverage -- --write   rewrite the allowlist from today's gaps

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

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

/** What the docs lack, and what they hold that they shouldn't. */
export interface CoverageGaps {
  /** Entry point -> exports with no entry, sorted. */
  readonly missing: Readonly<Record<string, readonly string[]>>;
  /** Reference page -> anchors of entries that name no export, sorted. */
  readonly stale: Readonly<Record<string, readonly string[]>>;
}

/** The anchor the site gives a heading: lower case, punctuation dropped, spaces to `-`. */
export const anchorOf = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s_-]/gu, "")
    .replaceAll(" ", "-");

const exportPattern =
  /^export (?:declare )?(?:abstract )?(?:const|let|function|class|interface|type|enum|namespace) (?<name>[\w$]+)/u;

/** A top-level export of an entry point. */
export interface Export {
  readonly name: string;
  readonly deprecated: boolean;
}

/**
 * A report's top-level exports. An export is deprecated when the `// @public`
 * line in the comments just above it says `@deprecated`, on every overload.
 */
export const exportsOf = (report: string): Export[] => {
  const deprecatedByName = new Map<string, boolean>();
  let comments: string[] = [];
  for (const line of report.split("\n")) {
    if (line.startsWith("//")) {
      comments.push(line);
      continue;
    }
    const name = exportPattern.exec(line)?.groups?.name;
    if (name !== undefined) {
      const deprecated = comments.some((comment) =>
        /^\/\/ @\w+.*@deprecated\b/u.test(comment),
      );
      deprecatedByName.set(
        name,
        (deprecatedByName.get(name) ?? true) && deprecated,
      );
    }
    comments = [];
  }
  return [...deprecatedByName].map(([name, deprecated]) => ({
    name,
    deprecated,
  }));
};

/** The anchors of a page's headings below its `#` title, outside code blocks. */
export const entriesOf = (markdown: string): string[] =>
  [
    ...markdown
      .replaceAll(/^```[\s\S]*?^```/gmu, "")
      .matchAll(/^#{2,6} (?<heading>.+)$/gmu),
  ].map((match) => anchorOf(match.groups?.heading ?? ""));

const unique = (names: readonly string[]): string[] =>
  [...new Set(names)].toSorted((a, b) => a.localeCompare(b, "en"));

/**
 * The Reference page a sandbox entry point's entries sit on, named like its
 * API report: `./sandboxes/docker` -> `sandboxes-docker`. The main entry
 * point (`.`) owns every other Reference page.
 */
export const referencePageOf = (subpath: string): string =>
  subpath.slice(2).replaceAll("/", "-");

/**
 * The Reference pages that hold an entry point's entries: a sandbox entry
 * point's own page, or, for the main entry point, every page no sandbox
 * entry point owns.
 */
export const pagesOfEntryPoint = <Page extends { readonly slug: string }>(
  subpath: string,
  entryPoints: readonly Pick<EntryPoint, "subpath">[],
  referencePages: readonly Page[],
): Page[] => {
  const owned = new Set(
    entryPoints
      .filter((entryPoint) => entryPoint.subpath !== ".")
      .map((entryPoint) => referencePageOf(entryPoint.subpath)),
  );
  return referencePages.filter(({ slug }) =>
    subpath === "." ? !owned.has(slug) : slug === referencePageOf(subpath),
  );
};

/** Every export with no entry, and every entry that names no export. */
export const findCoverageGaps = (input: {
  readonly entryPoints: readonly EntryPoint[];
  readonly referencePages: readonly ReferencePage[];
}): CoverageGaps => {
  const pagesOf = (subpath: string) =>
    pagesOfEntryPoint(subpath, input.entryPoints, input.referencePages);

  const missing: Record<string, string[]> = {};
  const stale: Record<string, string[]> = {};
  for (const { subpath, report } of input.entryPoints) {
    const exports = exportsOf(report);
    const exported = new Set(exports.map(({ name }) => anchorOf(name)));
    const pages = pagesOf(subpath);
    const entries = new Set(
      pages.flatMap(({ markdown }) => entriesOf(markdown)),
    );

    const names = unique(
      exports
        .filter(
          ({ name, deprecated }) => !deprecated && !entries.has(anchorOf(name)),
        )
        .map(({ name }) => name),
    );
    if (names.length > 0) {
      missing[subpath] = names;
    }
    for (const { slug, markdown } of pages) {
      const anchors = unique(entriesOf(markdown)).filter(
        (anchor) => !exported.has(anchor),
      );
      if (anchors.length > 0) {
        stale[slug] = anchors;
      }
    }
  }
  return { missing, stale };
};

/** `[key, name]` for every name in a key -> names record. */
const pairs = (
  record: CoverageGaps["missing"],
): (readonly [string, string])[] =>
  Object.entries(record).flatMap(([key, names]) =>
    names.map((name) => [key, name] as const),
  );

const lacks = (
  record: CoverageGaps["missing"],
  [key, name]: readonly [string, string],
): boolean => !(record[key] ?? []).includes(name);

/**
 * Every way the gaps differ from the committed allowlist of today's gaps,
 * one line each: a gap it lacks, and a name it holds that is no longer a gap.
 */
export const compareWithAllowlist = (
  gaps: CoverageGaps,
  allowlist: CoverageGaps,
): string[] => [
  ...pairs(gaps.missing)
    .filter((pair) => lacks(allowlist.missing, pair))
    .map(
      ([subpath, name]) =>
        `${subpath} exports ${name}, which has no Reference entry on ${subpath === "." ? "a Reference page" : `${referencePageOf(subpath)}.md`}`,
    ),
  ...pairs(gaps.stale)
    .filter((pair) => lacks(allowlist.stale, pair))
    .map(
      ([slug, anchor]) =>
        `${slug}.md#${anchor} is a Reference entry, but names no export of its entry point`,
    ),
  ...pairs(allowlist.missing)
    .filter((pair) => lacks(gaps.missing, pair))
    .map(
      ([subpath, name]) =>
        `${name} (${subpath}) is no longer missing an entry: remove it from the allowlist`,
    ),
  ...pairs(allowlist.stale)
    .filter((pair) => lacks(gaps.stale, pair))
    .map(
      ([slug, anchor]) =>
        `${slug}.md#${anchor} is no longer a stale entry: remove it from the allowlist`,
    ),
];

const ROOT = path.resolve(import.meta.dirname, "..");
const ALLOWLIST = path.join(
  import.meta.dirname,
  "docs-reference-coverage-allowlist.json",
);

const PackageJson = z.object({ exports: z.record(z.string(), z.unknown()) });
const Toc = z.object({
  groups: z.array(z.object({ title: z.string(), pages: z.array(z.string()) })),
});
const Gaps = z.object({
  missing: z.record(z.string(), z.array(z.string())),
  stale: z.record(z.string(), z.array(z.string())),
});

/** This repo's entry points with their API reports, and its Reference pages. */
export const readCoverageInput = async (): Promise<{
  entryPoints: EntryPoint[];
  referencePages: ReferencePage[];
}> => {
  const pkg = PackageJson.parse(
    JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8")),
  );
  const entryPoints = await Promise.all(
    Object.keys(pkg.exports).map(async (subpath) => {
      const name = subpath === "." ? "index" : referencePageOf(subpath);
      const report = await readFile(
        path.join(ROOT, "api-report", `${name}.api.md`),
        "utf8",
      );
      return { subpath, report };
    }),
  );

  const guide = path.join(ROOT, "docs", "guide");
  const toc = Toc.parse(
    JSON.parse(await readFile(path.join(guide, "toc.json"), "utf8")),
  );
  const slugs = toc.groups
    .filter(({ title }) => title === "Reference")
    .flatMap(({ pages }) => pages);
  const referencePages = await Promise.all(
    slugs.map(async (slug) => ({
      slug,
      markdown: await readFile(path.join(guide, `${slug}.md`), "utf8"),
    })),
  );
  return { entryPoints, referencePages };
};

/** The committed allowlist of today's gaps. */
export const readAllowlist = async (): Promise<CoverageGaps> =>
  Gaps.parse(JSON.parse(await readFile(ALLOWLIST, "utf8")));

if (process.argv[1] === import.meta.filename) {
  if (!process.argv.includes("--write")) {
    throw new Error("usage: npm run docs:coverage -- --write");
  }
  const gaps = findCoverageGaps(await readCoverageInput());
  await writeFile(ALLOWLIST, `${JSON.stringify(gaps, null, 2)}\n`);
}
