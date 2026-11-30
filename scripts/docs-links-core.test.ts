import { describe, expect, it } from "vitest";
import { compareWithAllowlist, findBrokenLinks } from "./docs-links-core.ts";
import type { UrlList } from "./docs-urls-core.ts";

const noUrls: UrlList = { urls: [], redirects: {}, aliases: {} };

/** The broken links in these markdown files, the only files that exist. */
const broken = (
  markdown: Record<string, string>,
  urlList: UrlList = noUrls,
  others: readonly string[] = [],
) =>
  findBrokenLinks({
    markdown,
    exists: (file) => Object.hasOwn(markdown, file) || others.includes(file),
    urlList,
  }).map(({ page, target }) => ({ page, target }));

describe("findBrokenLinks", () => {
  it("names the page and target of a link to a missing file", () => {
    expect(
      broken({
        "docs/guide/run.md":
          "# Run\n\nSee [hooks](./hooks.md) and [p](./prompts.md).\n",
        "docs/guide/prompts.md": "# Prompts\n",
      }),
    ).toStrictEqual([{ page: "docs/guide/run.md", target: "./hooks.md" }]);
  });

  it("names a link to a heading that is not on the page", () => {
    expect(
      broken({
        "docs/guide/run.md": [
          "# Run",
          "",
          "## Options",
          "",
          "[a](#options) [b](./prompts.md#built-in-prompt-arguments) [c](#missing) [d](./prompts.md#gone)",
        ].join("\n"),
        "docs/guide/prompts.md": "# Prompts\n\n## Built-in prompt arguments\n",
      }),
    ).toStrictEqual([
      { page: "docs/guide/run.md", target: "#missing" },
      { page: "docs/guide/run.md", target: "./prompts.md#gone" },
    ]);
  });

  it("matches anchors by the site's slug rule, not GitHub's", () => {
    // GitHub keeps the `.` and `_` the site drops, and anchors the `# Title`.
    expect(
      broken({
        "docs/guide/run.md": [
          "# Run",
          "",
          "## `wt.run()` and `RUN_ID`",
          "",
          "## Options",
          "",
          "## Options",
          "",
          "[a](#wtrun-and-run-id) [b](#wt.run-and-run_id) [c](#options-1) [d](#run)",
        ].join("\n"),
      }),
    ).toStrictEqual([
      { page: "docs/guide/run.md", target: "#wt.run-and-run_id" },
      { page: "docs/guide/run.md", target: "#run" },
    ]);
  });

  describe("an absolute aihero.dev/sandcastle link", () => {
    const urlList: UrlList = {
      urls: ["hooks", "hooks#host-hooks", "prompts", "prompts#arguments"],
      redirects: { "lifecycle-hooks": "hooks" },
      aliases: { "prompts#args": "prompts#arguments" },
    };
    const linking = (...targets: string[]) =>
      broken(
        { "README.md": targets.map((target) => `[x](${target})`).join("\n") },
        urlList,
      );

    it("resolves against the URL list, its redirects and its aliases", () => {
      expect(
        linking(
          "https://www.aihero.dev/sandcastle",
          "https://www.aihero.dev/sandcastle/",
          "https://aihero.dev/sandcastle/hooks#host-hooks",
          "https://www.aihero.dev/sandcastle/lifecycle-hooks",
          "https://www.aihero.dev/sandcastle/lifecycle-hooks#host-hooks",
          "https://www.aihero.dev/sandcastle/prompts#args",
        ),
      ).toStrictEqual([]);
    });

    it("names a URL not in the list", () => {
      expect(
        linking(
          "https://www.aihero.dev/sandcastle/missing",
          "https://www.aihero.dev/sandcastle/hooks#gone",
          "https://www.aihero.dev/sandcastle/lifecycle-hooks#gone",
        ),
      ).toStrictEqual([
        {
          page: "README.md",
          target: "https://www.aihero.dev/sandcastle/missing",
        },
        {
          page: "README.md",
          target: "https://www.aihero.dev/sandcastle/hooks#gone",
        },
        {
          page: "README.md",
          target: "https://www.aihero.dev/sandcastle/lifecycle-hooks#gone",
        },
      ]);
    });

    it("ignores other sites, and links that are not to files", () => {
      expect(
        linking(
          "https://zod.dev",
          "https://www.aihero.dev/workshops",
          "https://www.aihero.dev/sandcastle-pro",
          "mailto:someone@example.com",
        ),
      ).toStrictEqual([]);
    });
  });

  describe("a docs URL in a TSDoc comment in the source", () => {
    const urlList: UrlList = {
      urls: ["run", "run#run", "run#runoptions"],
      redirects: {},
      aliases: {},
    };
    const inSource = (sources: Record<string, string>) =>
      findBrokenLinks({
        markdown: {},
        sources,
        exists: () => false,
        urlList,
      }).map(({ page, target }) => ({ page, target }));

    it("resolves against the URL list, in @see, {@link} and bare forms", () => {
      expect(
        inSource({
          "src/run.ts": [
            "/**",
            " * Runs an agent.",
            " *",
            " * @see {@link https://www.aihero.dev/sandcastle/run#run | `run()`}",
            " */",
            "export const run = 1;",
            "/** Options. {@link https://www.aihero.dev/sandcastle/run#runoptions} */",
            "// https://aihero.dev/sandcastle/run",
          ].join("\n"),
        }),
      ).toStrictEqual([]);
    });

    it("names the file and URL of a link the list lacks", () => {
      expect(
        inSource({
          "src/run.ts": [
            "/**",
            " * Runs an agent.",
            " *",
            " * @see {@link https://www.aihero.dev/sandcastle/run#gone | `run()`}",
            " */",
            "export const run = 1;",
          ].join("\n"),
          "src/sandboxes/docker.ts":
            "/** @see https://www.aihero.dev/sandcastle/sandboxes-docker#docker */\n",
        }),
      ).toStrictEqual([
        {
          page: "src/run.ts",
          target: "https://www.aihero.dev/sandcastle/run#gone",
        },
        {
          page: "src/sandboxes/docker.ts",
          target: "https://www.aihero.dev/sandcastle/sandboxes-docker#docker",
        },
      ]);
    });

    it("ignores a docs URL outside a comment", () => {
      expect(
        inSource({
          "src/init.ts":
            'const docs = "https://www.aihero.dev/sandcastle/missing";\n',
        }),
      ).toStrictEqual([]);
    });
  });
});

describe("compareWithAllowlist", () => {
  const brokenLink = {
    page: "docs/guide/run.md",
    target: "./hooks.md",
    problem: "docs/guide/hooks.md does not exist",
  };

  it("passes when the allowlist holds exactly today's broken links", () => {
    expect(
      compareWithAllowlist([brokenLink], {
        "docs/guide/run.md": ["./hooks.md"],
      }),
    ).toStrictEqual([]);
  });

  it("names a broken link the allowlist lacks, with its page, target and problem", () => {
    expect(compareWithAllowlist([brokenLink], {})).toStrictEqual([
      "docs/guide/run.md links to ./hooks.md: docs/guide/hooks.md does not exist",
    ]);
  });

  it("names a listed link that now resolves", () => {
    expect(
      compareWithAllowlist([], { "README.md": ["./docs/guide/run.md#a"] }),
    ).toStrictEqual([
      "README.md links to ./docs/guide/run.md#a, which now resolves: remove it from the allowlist",
    ]);
  });
});
