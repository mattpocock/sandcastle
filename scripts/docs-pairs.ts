// The agent × sandbox pair pages, from their template and provider data. See
// docs-pairs-core.ts.
//
//   npm run docs:pairs   write every pair page, toc.json's offMenu list, and
//                        each provider Guide's links to its pairs
//
// scripts/docs-pairs.test.ts fails when a committed page, the list or a
// Guide's links differ from what this writes. Run `npm run docs:urls` and
// `npm run format` after it.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { agents } from "./docs-pairs/agents/index.ts";
import { sandboxes } from "./docs-pairs/sandboxes/index.ts";
import { generatePairDocs, guideSlugOf } from "./docs-pairs-core.ts";

const GUIDE = path.resolve(import.meta.dirname, "..", "docs", "guide");
const TOC = path.join(GUIDE, "toc.json");

const Toc = z.looseObject({ offMenu: z.array(z.string()).optional() });

const read = (slug: string) =>
  readFileSync(path.join(GUIDE, `${slug}.md`), "utf8");

/** The generator's input, and what the docs hold now. */
export const readPairInput = () => {
  const providerGuides = [...agents, ...sandboxes].map((provider) =>
    guideSlugOf(provider),
  );
  const guides = Object.fromEntries(
    providerGuides.map((slug) => [slug, read(slug)]),
  );
  // Every other `guide-*` page is a pair page, so a stray one fails the test.
  const pairPages = readdirSync(GUIDE)
    .filter((file) => file.startsWith("guide-") && file.endsWith(".md"))
    .map((file) => path.basename(file, ".md"))
    .filter((slug) => !providerGuides.includes(slug));
  const toc = Toc.parse(JSON.parse(readFileSync(TOC, "utf8")));
  return {
    input: { agents, sandboxes, guides },
    committed: {
      offMenu: toc.offMenu ?? [],
      pages: Object.fromEntries(pairPages.map((slug) => [slug, read(slug)])),
      guides,
    },
  };
};

if (process.argv[1] === import.meta.filename) {
  const { input, committed } = readPairInput();
  const generated = generatePairDocs(input);
  for (const slug of Object.keys(committed.pages)) {
    if (!Object.hasOwn(generated.pages, slug)) {
      throw new Error(
        `docs/guide/${slug}.md is no pair page: delete it, or give it a redirect in urls.json first`,
      );
    }
  }
  for (const [slug, markdown] of Object.entries({
    ...generated.pages,
    ...generated.guides,
  })) {
    writeFileSync(path.join(GUIDE, `${slug}.md`), markdown);
  }
  const toc: unknown = JSON.parse(readFileSync(TOC, "utf8"));
  writeFileSync(
    TOC,
    `${JSON.stringify({ ...Toc.parse(toc), offMenu: generated.offMenu }, null, 2)}\n`,
  );
  console.log(`Wrote ${Object.keys(generated.pages).length} pair pages`);
}
