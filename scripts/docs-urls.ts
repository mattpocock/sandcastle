// The published docs URL list, docs/guide/urls.json. See docs-urls-core.ts.
//
//   npm run docs:urls   rewrite the list from docs/guide (keeps redirects and aliases)
//
// scripts/docs-urls.test.ts fails when the committed list is stale, or a URL
// left with no redirect or alias. AGENTS.md says how to add one.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { publishedUrls, regenerateUrlList } from "./docs-urls-core.ts";
import type { UrlList } from "./docs-urls-core.ts";

const GUIDE = path.resolve(import.meta.dirname, "..", "docs", "guide");
const URL_LIST = path.join(GUIDE, "urls.json");

const Toc = z.object({
  start: z.string(),
  groups: z.array(z.object({ title: z.string(), pages: z.array(z.string()) })),
});
const Moves = z.record(z.string(), z.string());
const UrlListFile = z.object({
  urls: z.array(z.string()),
  redirects: Moves,
  aliases: Moves,
});

/** The URLs docs/guide publishes now. */
export const currentUrls = (): string[] => {
  const toc = Toc.parse(
    JSON.parse(readFileSync(path.join(GUIDE, "toc.json"), "utf8")),
  );
  const pages = [toc.start, ...toc.groups.flatMap((group) => group.pages)];
  return publishedUrls({
    toc,
    files: Object.fromEntries(
      pages.map((page) => [
        page,
        readFileSync(path.join(GUIDE, `${page}.md`), "utf8"),
      ]),
    ),
  });
};

/** The committed list. */
export const readUrlList = (): UrlList =>
  UrlListFile.parse(JSON.parse(readFileSync(URL_LIST, "utf8")));

if (process.argv[1] === import.meta.filename) {
  const result = regenerateUrlList(readUrlList(), currentUrls());
  if (result.ok) {
    writeFileSync(URL_LIST, `${JSON.stringify(result.list, null, 2)}\n`);
    console.log(`Wrote ${path.relative(process.cwd(), URL_LIST)}`);
  } else {
    console.error(result.problems.join("\n"));
    process.exitCode = 1;
  }
}
