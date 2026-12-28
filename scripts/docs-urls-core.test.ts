import { describe, expect, it } from "vitest";
import {
  checkUrlList,
  publishedUrls,
  readToc,
  regenerateUrlList,
  tocSections,
} from "./docs-urls-core.ts";

describe("publishedUrls", () => {
  it("publishes the off-menu pages too, with their anchors", () => {
    const urls = publishedUrls({
      toc: { start: "start", groups: [], offMenu: ["guide-codex-e2b"] },
      files: {
        start: "# Start\n",
        "guide-codex-e2b": "# Run Codex on E2B\n\n## The complete example\n",
      },
    });
    expect(urls).toStrictEqual([
      "guide-codex-e2b",
      "guide-codex-e2b#the-complete-example",
      "start",
    ]);
  });

  it("lists each page and each heading anchor the site gives it", () => {
    const urls = publishedUrls({
      toc: {
        start: "start",
        groups: [{ title: "Ref", pages: ["run"] }],
        offMenu: [],
      },
      files: {
        start: "# Start\n\n## What is it?\n\nText.\n",
        run: [
          "# `run()` and `createSandbox()`",
          "",
          "## `RunOptions`",
          "### Options",
          "## Dynamic context with `` !`command` ``",
          "## `createWorktree()` — a [worktree](./x.md) **lifecycle**",
          "### Options",
          "```bash",
          "# Or, a comment",
          "```",
        ].join("\n"),
      },
    });
    expect(urls).toStrictEqual([
      "run",
      "run#createworktree-a-worktree-lifecycle",
      "run#dynamic-context-with-command",
      "run#options",
      "run#options-1",
      "run#runoptions",
      "start",
      "start#what-is-it",
    ]);
  });
});

const list = (
  urls: string[],
  moves: {
    redirects?: Record<string, string>;
    aliases?: Record<string, string>;
  } = {},
) => ({ urls, redirects: {}, aliases: {}, ...moves });

describe("checkUrlList", () => {
  it("passes when nothing moved", () => {
    const urls = ["hooks", "hooks#host-hooks"];
    expect(checkUrlList(list(urls), urls)).toStrictEqual([]);
  });

  it("fails a renamed page with no redirect, naming the URL", () => {
    const committed = list(["hooks", "hooks#host-hooks"]);
    const current = ["lifecycle-hooks", "lifecycle-hooks#host-hooks"];
    expect(checkUrlList(committed, current)).toContain(
      "aihero.dev/sandcastle/hooks left the docs with no redirect: add one to docs/guide/urls.json",
    );
  });

  it("fails a renamed anchor with no alias, naming the URL", () => {
    const committed = list(["hooks", "hooks#host-hooks"]);
    expect(checkUrlList(committed, ["hooks", "hooks#on-the-host"])).toContain(
      "aihero.dev/sandcastle/hooks#host-hooks left the docs with no alias: add one to docs/guide/urls.json",
    );
  });

  it("passes a renamed anchor once it has an alias to its new heading", () => {
    const urls = ["hooks", "hooks#on-the-host"];
    const committed = list(urls, {
      aliases: { "hooks#host-hooks": "hooks#on-the-host" },
    });
    expect(checkUrlList(committed, urls)).toStrictEqual([]);
  });

  it("passes an anchor moved to another page once it has an alias there", () => {
    const urls = ["hooks", "run", "run#host-hooks"];
    const committed = list(urls, {
      aliases: { "hooks#host-hooks": "run#host-hooks" },
    });
    expect(checkUrlList(committed, urls)).toStrictEqual([]);
  });

  it("passes a renamed page once it has a redirect, and its anchors aliases", () => {
    const urls = ["lifecycle-hooks", "lifecycle-hooks#host-hooks"];
    const committed = list(urls, {
      redirects: { hooks: "lifecycle-hooks" },
      aliases: { "hooks#host-hooks": "lifecycle-hooks#host-hooks" },
    });
    expect(checkUrlList(committed, urls)).toStrictEqual([]);
  });

  it("fails a list that no longer matches the docs", () => {
    const committed = list(["hooks"]);
    expect(
      checkUrlList(committed, ["hooks", "hooks#host-hooks"]),
    ).toStrictEqual(["docs/guide/urls.json is stale: run `npm run docs:urls`"]);
  });

  it("fails a redirect to a page not in the list", () => {
    const urls = ["lifecycle-hooks"];
    const committed = list(urls, { redirects: { hooks: "lifecycle-hook" } });
    expect(checkUrlList(committed, urls)).toStrictEqual([
      "the redirect from aihero.dev/sandcastle/hooks points at aihero.dev/sandcastle/lifecycle-hook, which is not in docs/guide/urls.json",
    ]);
  });

  it("fails an alias to an anchor not in the list", () => {
    const urls = ["hooks", "hooks#on-the-host"];
    const committed = list(urls, {
      aliases: { "hooks#host-hooks": "hooks#on-host" },
    });
    expect(checkUrlList(committed, urls)).toStrictEqual([
      "the alias from aihero.dev/sandcastle/hooks#host-hooks points at aihero.dev/sandcastle/hooks#on-host, which is not in docs/guide/urls.json",
    ]);
  });

  it("passes an alias with no new heading to its nearest parent page", () => {
    const urls = ["hooks"];
    const committed = list(urls, { aliases: { "hooks#host-hooks": "hooks" } });
    expect(checkUrlList(committed, urls)).toStrictEqual([]);
  });

  it("fails a redirect to an anchor, which would drop the reader's own", () => {
    const urls = ["run", "run#hooks"];
    const committed = list(urls, { redirects: { hooks: "run#hooks" } });
    expect(checkUrlList(committed, urls)).toStrictEqual([
      "the redirect from aihero.dev/sandcastle/hooks points at an anchor: redirect to the page, and alias each anchor",
    ]);
  });

  it("fails a redirect or alias from a URL that is still published", () => {
    const urls = ["hooks", "hooks#host-hooks", "run"];
    const committed = list(urls, {
      redirects: { hooks: "run" },
      aliases: { "hooks#host-hooks": "run" },
    });
    expect(checkUrlList(committed, urls)).toStrictEqual([
      "the redirect from aihero.dev/sandcastle/hooks hides a published URL: remove it",
      "the alias from aihero.dev/sandcastle/hooks#host-hooks hides a published URL: remove it",
    ]);
  });

  // A server redirect keeps the reader's anchor, so /hooks#host-hooks lands
  // on run#host-hooks. The site follows an alias only when that anchor has no
  // heading, and it can follow only one.
  it("fails an alias the site cannot reach after its page's redirect", () => {
    const urls = ["run", "run#host-hooks", "run#setup"];
    const committed = list(urls, {
      redirects: { hooks: "run", setup: "run" },
      aliases: {
        "hooks#host-hooks": "run#setup",
        "hooks#options": "run",
        "setup#options": "run#setup",
      },
    });
    expect(checkUrlList(committed, urls)).toStrictEqual([
      "the alias from aihero.dev/sandcastle/hooks#host-hooks lands on aihero.dev/sandcastle/run#host-hooks, a published heading: rename that heading or retarget the alias",
      "the aliases from aihero.dev/sandcastle/hooks#options and aihero.dev/sandcastle/setup#options both land on aihero.dev/sandcastle/run#options: point them at the same place",
    ]);
  });
});

describe("regenerateUrlList", () => {
  it("takes the docs' URLs and keeps every redirect and alias", () => {
    const committed = list(["hooks", "hooks#host-hooks"], {
      redirects: { old: "hooks" },
    });
    const current = ["hooks", "hooks#on-the-host"];
    const aliases = { "hooks#host-hooks": "hooks#on-the-host" };
    expect(regenerateUrlList({ ...committed, aliases }, current)).toStrictEqual(
      {
        ok: true,
        list: list(current, { redirects: { old: "hooks" }, aliases }),
      },
    );
  });

  // Written, the list would forget the URL ever existed.
  it("refuses to drop a URL that left with no redirect or alias", () => {
    const committed = list(["hooks", "hooks#host-hooks"]);
    expect(regenerateUrlList(committed, ["hooks"])).toStrictEqual({
      ok: false,
      problems: [
        "aihero.dev/sandcastle/hooks#host-hooks left the docs with no alias: add one to docs/guide/urls.json",
      ],
    });
  });
});

describe("tocSections", () => {
  it("puts the start page in the Quick start, off-menu pages in Guides, and any other group in Learn", () => {
    expect(
      tocSections({
        offMenu: ["guide-codex-e2b"],
        start: "quick-start",
        groups: [
          { title: "Learn", pages: ["hooks"] },
          { title: "Running", pages: ["iterations"] },
          { title: "Guides", pages: ["guide-e2b"] },
          { title: "Reference", pages: ["run"] },
        ],
      }),
    ).toStrictEqual([
      { slug: "quick-start", section: "Quick start" },
      { slug: "hooks", section: "Learn" },
      { slug: "iterations", section: "Learn" },
      { slug: "guide-e2b", section: "Guides" },
      { slug: "run", section: "Reference" },
      { slug: "guide-codex-e2b", section: "Guides" },
    ]);
  });
});

describe("readToc", () => {
  it("reads docs/guide/toc.json", () => {
    const toc = readToc();
    expect(toc.start).toBe("quick-start");
    expect(toc.groups.flatMap((group) => group.pages)).toContain(
      "sandboxes-docker",
    );
  });
});
