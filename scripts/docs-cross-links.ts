// The cross-links check between the docs' sections: every inline-code mention
// of a public export in the Quick start, Learn and Guides links to its
// Reference entry (every mention, not only the first), and every Reference
// entry links to at least one Learn page.
//
// A page's section is its toc group: the toc's start page is the Quick start,
// and the Guides and Reference groups are themselves. Any other group counts
// as Learn. Exports and entries are found as the Reference coverage check
// (docs-reference-coverage.ts) finds them.
//
// Today's failures are allowlisted as a count per page in
// docs-cross-links-allowlist.json. The test in docs-cross-links.test.ts fails
// when a page has more failures than its count, and when it has fewer, so the
// counts only shrink.
//
//   npm run docs:cross-links -- --write   rewrite the allowlist from today's failures

import path from "node:path";
import { FileSystem } from "@effect/platform";
import { NodeContext, NodeRuntime } from "@effect/platform-node";
import { Effect } from "effect";
import { z } from "zod";
import {
  codeSpansOf,
  linksOf,
  proseLinesOf,
  targetOf,
} from "./docs-markdown.ts";
import type { EntryPoint } from "./docs-reference-coverage-gaps.ts";
import { pagesOfEntryPoint } from "./docs-reference-coverage-gaps.ts";
import { exportsOf } from "./docs-reference-coverage-sources.ts";
import { readEntryPoints } from "./docs-reference-coverage.ts";
import { pageAnchors, siteSlug } from "./docs-urls-core.ts";

/** A page in the toc, with the title of the toc group it sits in. */
export interface GuidePage {
  readonly slug: string;
  /** The toc group's title, or `"Quick start"` for the toc's start page. */
  readonly group: string;
  readonly markdown: string;
}

/** One unlinked mention, or one entry with no link to Learn. */
export interface CrossLinkFailure {
  readonly page: string;
  /** 1-based. */
  readonly line: number;
  readonly message: string;
}

/** A page's section, from its toc group. */
const sectionOf = (
  group: string,
): "Quick start" | "Learn" | "Guides" | "Reference" =>
  group === "Quick start" || group === "Guides" || group === "Reference"
    ? group
    : "Learn";

/**
 * Export name -> the `slug#anchor` of every entry it may link to. Holds every
 * export that is not deprecated, even one with no entry yet.
 */
const entryTargetsOf = (
  entryPoints: readonly EntryPoint[],
  referencePages: readonly GuidePage[],
): Map<string, Set<string>> => {
  const targets = new Map<string, Set<string>>();
  // Each page's anchors, worked out once rather than once per export.
  const anchorsOf = new Map(
    referencePages.map(({ markdown }) => [
      markdown,
      new Set(pageAnchors(markdown)),
    ]),
  );
  for (const { subpath, report } of entryPoints) {
    const pages = pagesOfEntryPoint(subpath, entryPoints, referencePages);
    for (const { name, deprecated } of exportsOf(report)) {
      if (deprecated) {
        continue;
      }
      const anchor = siteSlug(name);
      const forName = targets.get(name) ?? new Set();
      for (const { slug, markdown } of pages) {
        if (
          (anchorsOf.get(markdown) ?? new Set(pageAnchors(markdown))).has(
            anchor,
          )
        ) {
          forName.add(`${slug}#${anchor}`);
        }
      }
      targets.set(name, forName);
    }
  }
  return targets;
};

/** Every export mention on a page that does not link to its entry. */
const unlinkedMentionsOf = (
  page: GuidePage,
  targets: ReadonlyMap<string, ReadonlySet<string>>,
): CrossLinkFailure[] =>
  proseLinesOf(page.markdown)
    .filter(({ heading }) => heading === undefined)
    .flatMap(({ number, text }) => {
      const links = linksOf(text);
      return codeSpansOf(text).flatMap(({ start, code }) => {
        const name = code.endsWith("()") ? code.slice(0, -2) : code;
        const entries = targets.get(name);
        if (entries === undefined) {
          return [];
        }
        const link = links.find((l) => l.start < start && start < l.end);
        const target = link === undefined ? undefined : targetOf(link.href);
        const linked =
          target !== undefined &&
          entries.has(`${target.slug}#${target.anchor}`);
        return linked
          ? []
          : [
              {
                page: page.slug,
                line: number,
                message: `\`${code}\` does not link to its Reference entry`,
              },
            ];
      });
    });

/** Every entry on a Reference page with no link to a Learn page. */
const entriesWithoutLearnLinkOf = (
  page: GuidePage,
  learnSlugs: ReadonlySet<string>,
): CrossLinkFailure[] => {
  const lines = proseLinesOf(page.markdown);
  return lines.flatMap((line, index) => {
    if (line.heading === undefined || line.heading < 2) {
      return [];
    }
    const level = line.heading;
    const rest = lines.slice(index + 1);
    const end = rest.findIndex(
      ({ heading }) => heading !== undefined && heading <= level,
    );
    const body = end === -1 ? rest : rest.slice(0, end);
    const linksToLearn = body.some(({ text }) =>
      linksOf(text).some(({ href }) => {
        const target = targetOf(href);
        return target !== undefined && learnSlugs.has(target.slug);
      }),
    );
    return linksToLearn
      ? []
      : [
          {
            page: page.slug,
            line: line.number,
            message: `the entry ${line.text.replace(/^#+ /u, "")} links to no Learn page`,
          },
        ];
  });
};

/** Every unlinked export mention, and every entry with no link to Learn. */
export const findCrossLinkFailures = (input: {
  readonly entryPoints: readonly EntryPoint[];
  readonly pages: readonly GuidePage[];
}): CrossLinkFailure[] => {
  const referencePages = input.pages.filter(
    ({ group }) => sectionOf(group) === "Reference",
  );
  const learnSlugs = new Set(
    input.pages
      .filter(({ group }) => sectionOf(group) === "Learn")
      .map(({ slug }) => slug),
  );
  const targets = entryTargetsOf(input.entryPoints, referencePages);
  return input.pages.flatMap((page) =>
    sectionOf(page.group) === "Reference"
      ? entriesWithoutLearnLinkOf(page, learnSlugs)
      : unlinkedMentionsOf(page, targets),
  );
};

/** Page slug -> how many failures it may have. */
export type CrossLinkAllowlist = Readonly<Record<string, number>>;

/** Page slug -> how many failures it has, for pages with any. */
export const countByPage = (
  failures: readonly CrossLinkFailure[],
): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const { page } of failures) {
    counts[page] = (counts[page] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(counts).toSorted(([a], [b]) => a.localeCompare(b, "en")),
  );
};

/**
 * Every way the failures differ from the committed allowlist, one line each:
 * every failure on a page over its count, and every count higher than needed.
 */
export const compareWithAllowlist = (
  failures: readonly CrossLinkFailure[],
  allowlist: CrossLinkAllowlist,
): string[] => {
  const counts = countByPage(failures);
  const pages = [
    ...new Set([...Object.keys(counts), ...Object.keys(allowlist)]),
  ].toSorted((a, b) => a.localeCompare(b, "en"));
  return pages.flatMap((page) => {
    const count = counts[page] ?? 0;
    const allowed = allowlist[page] ?? 0;
    if (count > allowed) {
      return failures
        .filter((failure) => failure.page === page)
        .map(
          ({ line, message }) =>
            `${page}.md:${line}: ${message} (${count} failures on ${page}.md, the allowlist allows ${allowed})`,
        );
    }
    if (count < allowed) {
      return [
        `${page}.md has ${count} cross-link failures, but the allowlist allows ${allowed}: lower it to ${count}`,
      ];
    }
    return [];
  });
};

const ROOT = path.resolve(import.meta.dirname, "..");
const GUIDE = path.join(ROOT, "docs", "guide");
const ALLOWLIST = path.join(
  import.meta.dirname,
  "docs-cross-links-allowlist.json",
);

const Toc = z.object({
  start: z.string(),
  groups: z.array(z.object({ title: z.string(), pages: z.array(z.string()) })),
});

/** This repo's entry points with their API reports, and every page in its toc. */
export const readCrossLinkInput: Effect.Effect<
  { entryPoints: EntryPoint[]; pages: GuidePage[] },
  unknown,
  FileSystem.FileSystem
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const entryPoints = yield* readEntryPoints;
  const toc = Toc.parse(
    JSON.parse(yield* fs.readFileString(path.join(GUIDE, "toc.json"))),
  );
  const grouped = [
    { slug: toc.start, group: "Quick start" },
    ...toc.groups.flatMap(({ title, pages }) =>
      pages.map((slug) => ({ slug, group: title })),
    ),
  ];
  const pages = yield* Effect.all(
    grouped.map(({ slug, group }) =>
      Effect.map(
        fs.readFileString(path.join(GUIDE, `${slug}.md`)),
        (markdown) => ({ slug, group, markdown }),
      ),
    ),
  );
  return { entryPoints, pages };
});

/** The committed allowlist of today's failures. */
export const readAllowlist: Effect.Effect<
  CrossLinkAllowlist,
  unknown,
  FileSystem.FileSystem
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return z
    .record(z.string(), z.number().int().positive())
    .parse(JSON.parse(yield* fs.readFileString(ALLOWLIST)));
});

if (process.argv[1] === import.meta.filename) {
  if (!process.argv.includes("--write")) {
    throw new Error("usage: npm run docs:cross-links -- --write");
  }
  NodeRuntime.runMain(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const failures = findCrossLinkFailures(yield* readCrossLinkInput);
      yield* fs.writeFileString(
        ALLOWLIST,
        `${JSON.stringify(countByPage(failures), null, 2)}\n`,
      );
    }).pipe(Effect.provide(NodeContext.layer)),
  );
}
