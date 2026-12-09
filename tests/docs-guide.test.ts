import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

// The user docs are three things kept in step: the pages in docs/guide/, its
// toc.json, and the README's Documentation list. See CLAUDE.md. The toc's
// off-menu pages (the generated agent × sandbox pages) stay out of the README.
// Links and anchors are checked by scripts/docs-links.test.ts.
const root = path.resolve(import.meta.dirname, "..");
const guide = path.join(root, "docs", "guide");

const Toc = z.object({
  start: z.string(),
  groups: z.array(z.object({ title: z.string(), pages: z.array(z.string()) })),
  offMenu: z.array(z.string()),
});
const toc = Toc.parse(
  JSON.parse(readFileSync(path.join(guide, "toc.json"), "utf8")),
);
const onMenu = [toc.start, ...toc.groups.flatMap((group) => group.pages)];
const listed = [...onMenu, ...toc.offMenu];
const pages = readdirSync(guide)
  .filter((file) => file.endsWith(".md"))
  .map((file) => path.basename(file, ".md"));

const withoutCode = (markdown: string) =>
  markdown.replaceAll(/^```[\s\S]*?^```/gmu, "");
const read = (slug: string) =>
  withoutCode(readFileSync(path.join(guide, `${slug}.md`), "utf8"));

/** The README and every guide page: where readers go, so no ADRs. */
const userDocs = [
  "README.md",
  ...pages.map((slug) => path.join("docs", "guide", `${slug}.md`)),
];

describe("docs/guide", () => {
  it("lists every page in toc.json exactly once", () => {
    expect(new Set(listed)).toStrictEqual(new Set(pages));
    expect(listed).toHaveLength(pages.length);
  });

  it.each(pages)("opens %s with its one # title", (slug) => {
    const markdown = read(slug);
    expect(markdown).toMatch(/^# \S/u);
    expect(markdown.match(/^# /gmu)).toHaveLength(1);
  });

  it.each(onMenu)("links %s from the README", (slug) => {
    const readme = readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain(`(./docs/guide/${slug}.md)`);
  });

  it("keeps the off-menu pages out of the README", () => {
    const readme = readFileSync(path.join(root, "README.md"), "utf8");
    expect(toc.offMenu).not.toHaveLength(0);
    for (const slug of toc.offMenu) {
      expect(readme).not.toContain(`(./docs/guide/${slug}.md)`);
    }
  });

  it.each(userDocs)("never sends readers of %s to an ADR", (file) => {
    const markdown = readFileSync(path.join(root, file), "utf8");
    expect(markdown).not.toMatch(/\badr\//iu);
    expect(markdown).not.toMatch(/\bADRs?\b/u);
  });
});
