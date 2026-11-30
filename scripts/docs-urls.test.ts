import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { checkUrlList } from "./docs-urls-core.ts";
import { currentUrls, readUrlList } from "./docs-urls.ts";

// docs/guide/urls.json against the docs as they are: fresh, and every URL
// that ever left has a redirect or alias. See scripts/docs-urls-core.ts.
describe("docs/guide/urls.json", () => {
  it("matches the docs, with a redirect or alias for every URL that left", () => {
    expect(checkUrlList(readUrlList(), currentUrls())).toStrictEqual([]);
  });

  it("lists every page in toc.json", () => {
    const toc = z
      .object({
        start: z.string(),
        groups: z.array(z.object({ pages: z.array(z.string()) })),
        offMenu: z.array(z.string()),
      })
      .parse(JSON.parse(readFileSync("docs/guide/toc.json", "utf8")));
    const tocPages = [
      toc.start,
      ...toc.groups.flatMap(({ pages }) => pages),
      ...toc.offMenu,
    ];
    const pages = readUrlList().urls.filter((url) => !url.includes("#"));
    expect(pages.toSorted()).toStrictEqual([...new Set(tocPages)].toSorted());
    expect(pages).not.toContain("glossary");
    expect(pages).toContain("quick-start");
    expect(pages).toContain("guide-codex-e2b");
    expect(pages).toStrictEqual(
      currentUrls().filter((url) => !url.includes("#")),
    );
  });
});
