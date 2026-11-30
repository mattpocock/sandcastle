import { readFileSync } from "node:fs";
import path from "node:path";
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
    const pages = readUrlList().urls.filter((url) => !url.includes("#"));
    expect(pages).toContain("getting-started");
    expect(pages).not.toContain("glossary");
    const toc = z
      .object({
        start: z.string(),
        groups: z.array(z.object({ pages: z.array(z.string()) })),
      })
      .parse(
        JSON.parse(
          readFileSync(
            path.join(import.meta.dirname, "..", "docs", "guide", "toc.json"),
            "utf8",
          ),
        ),
      );
    const tocPages = [toc.start, ...toc.groups.flatMap((group) => group.pages)];
    expect(pages.toSorted()).toStrictEqual(tocPages.toSorted());
  });
});
