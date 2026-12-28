// The published docs URLs: every page aihero.dev/sandcastle serves from
// docs/guide/, and every heading anchor on it. docs/guide/urls.json commits
// them, with a redirect for each page that left and an alias for each anchor
// that left, so a link someone posted keeps working after a rename.
//
// A URL here is site-relative to aihero.dev/sandcastle: `prompts` for a page,
// `prompts#built-in-prompt-arguments` for a heading on it.

import { readFileSync } from "node:fs";
import slugify from "@sindresorhus/slugify";
import { z } from "zod";

export const TOC_FILE = new URL("../docs/guide/toc.json", import.meta.url);

/**
 * docs/guide/toc.json. Keys sit in the file's order and unknown keys stay, so
 * a parsed toc writes back unchanged.
 */
const TocFile = z.looseObject({
  offMenu: z.array(z.string()).default([]),
  start: z.string(),
  groups: z.array(z.object({ title: z.string(), pages: z.array(z.string()) })),
});

export type Toc = z.output<typeof TocFile>;

/** docs/guide/toc.json, parsed. Every docs script reads it through here. */
export const readToc = (): Toc =>
  TocFile.parse(JSON.parse(readFileSync(TOC_FILE, "utf8")));

/** Every page the toc lists: on the menu or off it. */
export const tocPages = (toc: Toc): string[] => [
  toc.start,
  ...toc.groups.flatMap((group) => group.pages),
  ...toc.offMenu,
];

export type Section = "Quick start" | "Learn" | "Guides" | "Reference";
const sectionOf = (title: string): Section =>
  title === "Guides" || title === "Reference" ? title : "Learn";

/**
 * Each toc page with its section: the start page is the Quick start, off-menu
 * pages are Guides, and a group other than Guides or Reference is Learn.
 */
export const tocSections = (toc: Toc): { slug: string; section: Section }[] => [
  { slug: toc.start, section: "Quick start" },
  ...toc.groups.flatMap(({ title, pages }) =>
    pages.map((slug) => ({ slug, section: sectionOf(title) })),
  ),
  ...toc.offMenu.map((slug) => ({ slug, section: "Guides" as const })),
];

/** docs/guide/urls.json. */
export interface UrlList {
  /** Every published page and heading anchor, sorted. */
  readonly urls: readonly string[];
  /** A page that left -> the page that took it over. */
  readonly redirects: Readonly<Record<string, string>>;
  /** An anchor that left (`page#anchor`) -> its new home, `page#anchor` or `page`. */
  readonly aliases: Readonly<Record<string, string>>;
}

/**
 * The id aihero.dev gives a heading: @sindresorhus/slugify, without
 * decamelizing, dropping `&`, `.` and `/`. The site's own rule, so an anchor
 * here is the one a reader copies from the page.
 */
export const siteSlug = (text: string): string =>
  slugify(text, {
    decamelize: false,
    customReplacements: [
      ["&", ""],
      [".", ""],
      ["/", ""],
    ],
  });

/** A code span's text: CommonMark strips one space from each side of both. */
const codeSpanText = (content: string) =>
  /^ [\s\S]*[^ ][\s\S]* $/u.test(content) ? content.slice(1, -1) : content;

/** The text a heading renders as: code spans kept, link targets and emphasis dropped. */
const renderedText = (markdown: string): string =>
  markdown
    .split(/(?<span>(?<ticks>`+)[\s\S]*?[^`]\k<ticks>(?!`))/u)
    .map((part, index) => {
      // split() puts each match's groups after it: [text, span, ticks, text…].
      if (index % 3 === 2) return "";
      if (index % 3 === 1) {
        const ticks = /^`+/u.exec(part)?.[0].length ?? 1;
        return codeSpanText(part.slice(ticks, -ticks));
      }
      return part
        .replaceAll(/!?\[(?<label>[^\]]*)\]\([^)]*\)/gu, "$<label>")
        .replaceAll(/\*+|__/gu, "")
        .replaceAll(/\\(?<char>.)/gu, "$<char>");
    })
    .join("");

/** A `##`-and-below heading: its level (2 to 6) and the anchor the site gives it. */
export interface PageHeading {
  readonly level: number;
  readonly anchor: string;
  /** The heading's slug before the site numbers a repeat: `options` for `options-1`. */
  readonly slug: string;
}

/**
 * A page's `##`-and-below headings, in page order (the `# Title` renders
 * without an anchor), each with the anchor aihero.dev gives it.
 */
export const pageHeadings = (markdown: string): PageHeading[] => {
  const headings: PageHeading[] = [];
  const seen = new Map<string, number>();
  let fence: string | undefined;
  for (const line of markdown.split("\n")) {
    const fenceMark = /^\s*(?<mark>`{3,}|~{3,})/u.exec(line)?.groups?.mark;
    if (fence !== undefined) {
      if (fenceMark?.startsWith(fence) === true) fence = undefined;
      continue;
    }
    if (fenceMark !== undefined) {
      fence = fenceMark;
      continue;
    }
    const heading =
      /^ {0,3}(?<level>#{2,6})[ \t]+(?<text>.+?)(?:[ \t]+#+)?[ \t]*$/u.exec(
        line,
      )?.groups;
    if (heading?.text === undefined) continue;
    // The site counts repeats on the page: `options`, then `options-1`.
    const base = siteSlug(renderedText(heading.text));
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    headings.push({
      level: heading.level?.length ?? 0,
      anchor: count === 0 ? base : `${base}-${count}`,
      slug: base,
    });
  }
  return headings;
};

/** The anchors aihero.dev gives a page's `##`-and-below headings, in page order. */
export const pageAnchors = (markdown: string): string[] =>
  pageHeadings(markdown).map(({ anchor }) => anchor);

/**
 * Every URL the site publishes for these pages: each toc page (off-menu ones
 * included), and each of
 * its `##`-and-below headings (the `# Title` renders without an anchor).
 */
export const publishedUrls = ({
  toc,
  files,
}: {
  readonly toc: Toc;
  /** Each page's markdown, by slug. */
  readonly files: Readonly<Record<string, string>>;
}): string[] => {
  const pages = tocPages(toc);
  const anchors = pages.flatMap((page) =>
    pageAnchors(files[page] ?? "").map((anchor) => `${page}#${anchor}`),
  );
  return [...pages, ...anchors].toSorted();
};

const FILE = "docs/guide/urls.json";
const site = (url: string) => `aihero.dev/sandcastle/${url}`;

/** The URLs that left the docs with no redirect (a page) or alias (an anchor). */
const leftWithoutMove = (
  committed: UrlList,
  published: ReadonlySet<string>,
): string[] =>
  committed.urls.flatMap((url) => {
    if (published.has(url)) return [];
    const [moves, kind] = url.includes("#")
      ? [committed.aliases, "alias"]
      : [committed.redirects, "redirect"];
    return Object.hasOwn(moves, url)
      ? []
      : [`${site(url)} left the docs with no ${kind}: add one to ${FILE}`];
  });

/**
 * Aliases the site cannot follow. A page redirect keeps the reader's anchor,
 * so `hooks#host-hooks` lands on `run#host-hooks` once `hooks` redirects to
 * `run`. The site follows an alias only when no heading has that anchor, and
 * it can follow only one alias from each landing anchor.
 */
const unreachableAliases = (
  committed: UrlList,
  published: ReadonlySet<string>,
): string[] => {
  const byLanding = new Map<string, { from: string; to: string }[]>();
  const shadowed: string[] = [];
  for (const [from, to] of Object.entries(committed.aliases)) {
    const [page = "", anchor = ""] = from.split("#");
    const landingPage = published.has(page) ? page : committed.redirects[page];
    if (landingPage === undefined || landingPage === page) continue;
    const landing = `${landingPage}#${anchor}`;
    if (landing === to) continue;
    if (published.has(landing)) {
      shadowed.push(
        `the alias from ${site(from)} lands on ${site(landing)}, a published heading: rename that heading or retarget the alias`,
      );
      continue;
    }
    byLanding.set(landing, [...(byLanding.get(landing) ?? []), { from, to }]);
  }
  const ambiguous = [...byLanding].flatMap(([landing, aliases]) =>
    new Set(aliases.map(({ to }) => to)).size > 1
      ? [
          `the aliases from ${aliases.map(({ from }) => site(from)).join(" and ")} both land on ${site(landing)}: point them at the same place`,
        ]
      : [],
  );
  return [...shadowed, ...ambiguous];
};

/**
 * What is wrong with the committed URL list, given the URLs the docs publish
 * now: one message per problem, each naming the URL. Empty when it is right.
 */
export const checkUrlList = (
  committed: UrlList,
  current: readonly string[],
): string[] => {
  const published = new Set(current);
  const stale =
    committed.urls.length !== current.length ||
    committed.urls.some((url, index) => url !== current[index]);
  const left = leftWithoutMove(committed, published);
  const moves = [
    ...Object.entries(committed.redirects).map(([from, to]) => ({
      kind: "redirect",
      from,
      to,
    })),
    ...Object.entries(committed.aliases).map(([from, to]) => ({
      kind: "alias",
      from,
      to,
    })),
  ];
  const badMoves = moves.flatMap(({ kind, from, to }) => {
    const move = `the ${kind} from ${site(from)}`;
    if (published.has(from)) {
      return [`${move} hides a published URL: remove it`];
    }
    if (kind === "redirect" && to.includes("#")) {
      // A server redirect to `page#anchor` replaces the reader's own anchor.
      return [
        `${move} points at an anchor: redirect to the page, and alias each anchor`,
      ];
    }
    return published.has(to)
      ? []
      : [`${move} points at ${site(to)}, which is not in ${FILE}`];
  });
  return [
    ...(stale ? [`${FILE} is stale: run \`npm run docs:urls\``] : []),
    ...left,
    ...badMoves,
    ...unreachableAliases(committed, published),
  ];
};

const sortedKeys = (record: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b, "en")),
  );

/**
 * The URL list for the docs as they are now, keeping every redirect and
 * alias. Refuses while a URL has left with no redirect or alias: written, the
 * list would forget that URL was ever published.
 */
export const regenerateUrlList = (
  committed: UrlList,
  current: readonly string[],
):
  | { readonly ok: true; readonly list: UrlList }
  | { readonly ok: false; readonly problems: string[] } => {
  const problems = leftWithoutMove(committed, new Set(current));
  return problems.length > 0
    ? { ok: false, problems }
    : {
        ok: true,
        list: {
          urls: [...current],
          redirects: sortedKeys(committed.redirects),
          aliases: sortedKeys(committed.aliases),
        },
      };
};
