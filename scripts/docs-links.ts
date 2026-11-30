// The link check over the real docs, and the docs URLs in the source's
// comments. See docs-links-core.ts.
//
// Today's broken links are allowlisted in docs-links-allowlist.json. The test
// in docs-links.test.ts fails on a broken link the allowlist lacks, and on a
// listed link that now resolves, so the list only shrinks.
//
//   npm run docs:links -- --write   rewrite the allowlist from today's broken links

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { findBrokenLinks, toAllowlist } from "./docs-links-core.ts";
import type { LinkAllowlist } from "./docs-links-core.ts";
import { readUrlList } from "./docs-urls.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const ALLOWLIST = path.join(import.meta.dirname, "docs-links-allowlist.json");

/** Every `.ts` file under src/, by repo-relative `/`-separated path. */
const sourceFiles = (): string[] =>
  readdirSync(path.join(ROOT, "src"), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts"))
    .map((file) => `src/${file.split(path.sep).join("/")}`)
    .toSorted((a, b) => a.localeCompare(b, "en"));

/**
 * The README and every guide page, and every source file (for the docs URLs
 * in its TSDoc), by repo-relative path; the URL list.
 */
export const readDocsLinksInput = (): Parameters<typeof findBrokenLinks>[0] & {
  readonly sources: Readonly<Record<string, string>>;
} => {
  const files = [
    "README.md",
    ...readdirSync(path.join(ROOT, "docs", "guide"))
      .filter((file) => file.endsWith(".md"))
      .map((file) => `docs/guide/${file}`),
  ];
  return {
    markdown: Object.fromEntries(
      files.map((file) => [file, readFileSync(path.join(ROOT, file), "utf8")]),
    ),
    sources: Object.fromEntries(
      sourceFiles().map((file) => [
        file,
        readFileSync(path.join(ROOT, file), "utf8"),
      ]),
    ),
    exists: (file) => existsSync(path.join(ROOT, file)),
    urlList: readUrlList(),
  };
};

/** The committed allowlist of today's broken links. */
export const readLinkAllowlist = (): LinkAllowlist =>
  z
    .record(z.string(), z.array(z.string()))
    .parse(JSON.parse(readFileSync(ALLOWLIST, "utf8")));

if (process.argv[1] === import.meta.filename) {
  if (!process.argv.includes("--write")) {
    throw new Error("usage: npm run docs:links -- --write");
  }
  const allowlist = toAllowlist(findBrokenLinks(readDocsLinksInput()));
  writeFileSync(ALLOWLIST, `${JSON.stringify(allowlist, null, 2)}\n`);
}
