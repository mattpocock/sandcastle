import { describe, expect, it } from "vitest";
import { compareWithAllowlist, findBrokenLinks } from "./docs-links-core.ts";
import { readDocsLinksInput, readLinkAllowlist } from "./docs-links.ts";

// Every link in docs/guide/ and the README against the allowlist of today's
// broken ones: a new broken link fails, and so does a listed one that now
// resolves. See scripts/docs-links-core.ts.
describe("links in docs/guide and the README", () => {
  it("resolve, apart from the allowlisted ones", () => {
    expect(
      compareWithAllowlist(
        findBrokenLinks(readDocsLinksInput()),
        readLinkAllowlist(),
      ),
    ).toStrictEqual([]);
  });

  it("are read from the README and every guide page", () => {
    const pages = Object.keys(readDocsLinksInput().markdown);
    expect(pages).toContain("README.md");
    expect(pages).toContain("docs/guide/getting-started.md");
  });
});
