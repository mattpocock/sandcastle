// The link check: every link in the user docs (docs/guide/ and the README)
// resolves. A relative link must name a file that exists, and its anchor a
// heading on that page under aihero.dev's heading-slug rule. An absolute
// aihero.dev/sandcastle link must name a URL in docs/guide/urls.json, or one
// it redirects or aliases. So must every aihero.dev/sandcastle URL in a
// comment in the source, where TSDoc links each export to its entry.

import path from "node:path";
import { pageAnchors } from "./docs-urls-core.ts";
import type { UrlList } from "./docs-urls-core.ts";

/** A link that does not resolve. */
export interface BrokenLink {
  /** The repo-relative file the link is on. */
  readonly page: string;
  /** The link's target, as written. */
  readonly target: string;
  /** Why it does not resolve. */
  readonly problem: string;
}

/** The targets of a page's inline links and images, outside code. */
const targetsOf = (markdown: string): string[] => {
  const prose = markdown
    .replaceAll(/^ {0,3}(?<fence>`{3,}|~{3,})[\s\S]*?^ {0,3}\k<fence>/gmu, "")
    .replaceAll(/(?<ticks>`+)[\s\S]*?[^`]\k<ticks>(?!`)/gu, "");
  return [...prose.matchAll(/\]\((?<target>[^)\s]+)(?:\s+"[^"]*")?\)/gu)].map(
    (match) => match.groups?.target ?? "",
  );
};

/** The site the docs publish to: aihero.dev/sandcastle, with or without www. */
const SITE = /^https?:\/\/(?:www\.)?aihero\.dev\/sandcastle(?=[/?#]|$)/u;

/**
 * Whether the site serves a URL (`page` or `page#anchor`, site-relative): one
 * the list publishes, one it aliases, or one on a page it redirects. A
 * redirect keeps the reader's anchor, so `old#a` lands on `new#a`.
 */
const served = (url: string, list: UrlList): boolean => {
  const [page = "", anchor] = url.split("#");
  const landingPage = list.urls.includes(page) ? page : list.redirects[page];
  if (landingPage === undefined) return false;
  if (anchor === undefined) return true;
  return (
    list.urls.includes(`${landingPage}#${anchor}`) ||
    Object.hasOwn(list.aliases, url)
  );
};

/** Every aihero.dev/sandcastle URL in a source file's comments. */
const commentLinksOf = (source: string): string[] =>
  [...source.matchAll(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu)].flatMap(([comment]) =>
    [
      ...comment.matchAll(
        /https?:\/\/(?:www\.)?aihero\.dev\/sandcastle(?:[/?#][^\s|}>)\]"'`]*)?/gu,
      ),
    ].map(([url]) => url),
  );

/** What is wrong with an absolute link to the site, if anything. */
const siteLinkProblem = (target: string, list: UrlList): string[] => {
  const rest = target.replace(SITE, "");
  const [pathAndQuery = "", anchor] = rest.split("#");
  const page = pathAndQuery.split("?")[0]?.replaceAll(/^\/|\/$/gu, "") ?? "";
  if (page === "") return [];
  const url = anchor === undefined ? page : `${page}#${anchor}`;
  return served(url, list)
    ? []
    : [`aihero.dev/sandcastle/${url} is not in docs/guide/urls.json`];
};

/** What is wrong with a relative link from a page, if anything. */
const relativeLinkProblem = ({
  page,
  target,
  anchors,
  exists,
}: {
  readonly page: string;
  readonly target: string;
  readonly anchors: (file: string) => readonly string[] | undefined;
  readonly exists: (file: string) => boolean;
}): string[] => {
  const [file = "", anchor] = target.split("#");
  const resolved =
    file === "" ? page : path.posix.join(path.posix.dirname(page), file);
  const headings = anchors(resolved);
  if (headings === undefined) {
    return exists(resolved) ? [] : [`${resolved} does not exist`];
  }
  return anchor === undefined || headings.includes(anchor)
    ? []
    : [`${resolved} has no heading #${anchor}`];
};

/** A link with a scheme (`https:`, `mailto:`) points outside the repo. */
const SCHEME = /^[a-z][a-z\d+.-]*:/iu;

/** What is wrong with one link, if anything. */
const linkProblems = (
  link: Parameters<typeof relativeLinkProblem>[0] & {
    readonly urlList: UrlList;
  },
): string[] => {
  if (SITE.test(link.target)) return siteLinkProblem(link.target, link.urlList);
  if (SCHEME.test(link.target)) return [];
  return relativeLinkProblem(link);
};

/**
 * Every link in the given markdown files that does not resolve, in page
 * order, then every docs URL in a source file's comments that the URL list
 * lacks. `markdown` holds every markdown file a link may come from or point
 * at, by repo-relative path; `exists` says whether any other file does.
 * `sources` holds the TypeScript source files, by repo-relative path.
 */
export const findBrokenLinks = ({
  markdown,
  sources = {},
  exists,
  urlList,
}: {
  readonly markdown: Readonly<Record<string, string>>;
  readonly sources?: Readonly<Record<string, string>>;
  readonly exists: (file: string) => boolean;
  readonly urlList: UrlList;
}): BrokenLink[] => {
  const cache = new Map<string, readonly string[]>();
  const anchors = (file: string) => {
    const text = markdown[file];
    if (text === undefined) return undefined;
    const found = cache.get(file) ?? pageAnchors(text);
    cache.set(file, found);
    return found;
  };
  return [
    ...Object.entries(markdown).flatMap(([page, text]) =>
      targetsOf(text).flatMap((target) =>
        linkProblems({ page, target, anchors, exists, urlList }).map(
          (problem) => ({ page, target, problem }),
        ),
      ),
    ),
    ...Object.entries(sources).flatMap(([page, source]) =>
      commentLinksOf(source).flatMap((target) =>
        siteLinkProblem(target, urlList).map((problem) => ({
          page,
          target,
          problem,
        })),
      ),
    ),
  ];
};

/** The committed allowlist of today's broken links: page -> targets, sorted. */
export type LinkAllowlist = Readonly<Record<string, readonly string[]>>;

/** Today's broken links as an allowlist. */
export const toAllowlist = (broken: readonly BrokenLink[]): LinkAllowlist => {
  const byPage = new Map<string, Set<string>>();
  for (const { page, target } of broken) {
    byPage.set(page, (byPage.get(page) ?? new Set()).add(target));
  }
  return Object.fromEntries(
    [...byPage]
      .toSorted(([a], [b]) => a.localeCompare(b, "en"))
      .map(([page, targets]) => [
        page,
        [...targets].toSorted((a, b) => a.localeCompare(b, "en")),
      ]),
  );
};

/**
 * Every way the broken links differ from the allowlist, one line each: a
 * broken link it lacks, and a link it holds that now resolves.
 */
export const compareWithAllowlist = (
  broken: readonly BrokenLink[],
  allowlist: LinkAllowlist,
): string[] => {
  const isBroken = new Set(
    broken.map(({ page, target }) => `${page}\0${target}`),
  );
  return [
    ...broken
      .filter(({ page, target }) => !(allowlist[page] ?? []).includes(target))
      .map(
        ({ page, target, problem }) => `${page} links to ${target}: ${problem}`,
      ),
    ...Object.entries(allowlist).flatMap(([page, targets]) =>
      targets
        .filter((target) => !isBroken.has(`${page}\0${target}`))
        .map(
          (target) =>
            `${page} links to ${target}, which now resolves: remove it from the allowlist`,
        ),
    ),
  ];
};
