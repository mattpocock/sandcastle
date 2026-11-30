import { NodeFileSystem } from "@effect/platform-node";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  compareWithAllowlist,
  findCrossLinkFailures,
  readAllowlist,
  readCrossLinkInput,
} from "./docs-cross-links.ts";
import type { GuidePage } from "./docs-cross-links.ts";

/** An API Extractor report holding the given declarations. */
const report = (...declarations: string[]) =>
  [
    '## API Report File for "@ai-hero/sandcastle"',
    "",
    "```ts",
    "",
    ...declarations.flatMap((declaration) => [declaration, ""]),
    "```",
    "",
  ].join("\n");

const entryPoints = [
  {
    subpath: ".",
    report: report(
      "// @public\nexport const run: () => void;",
      "// @public\nexport interface RunOptions {\n}",
    ),
  },
];

const runPage: GuidePage = {
  slug: "run",
  section: "Reference",
  markdown:
    "# Run\n\n## `run()`\n\nRuns an agent. See [Iterations](./iterations.md).\n\n## `RunOptions`\n\nOptions, see [Iterations](./iterations.md#loop).\n",
};

describe("findCrossLinkFailures", () => {
  it("fails an unlinked export mention in a Learn page, naming the page and line", () => {
    const failures = findCrossLinkFailures({
      entryPoints,
      pages: [
        runPage,
        {
          slug: "iterations",
          section: "Learn",
          markdown: "# Iterations\n\nCall `run()` to start.\n",
        },
      ],
    });
    expect(failures).toStrictEqual([
      {
        page: "iterations",
        line: 3,
        message: "`run()` does not link to its Reference entry",
      },
    ]);
  });

  it("passes a mention linked to its entry, every time it appears, called or not", () => {
    const failures = findCrossLinkFailures({
      entryPoints,
      pages: [
        runPage,
        {
          slug: "iterations",
          section: "Learn",
          markdown:
            "# Iterations\n\nCall [`run()`](./run.md#run), then [`run()`](run.md#run) with [`RunOptions`](./run.md#runoptions).\n",
        },
      ],
    });
    expect(failures).toStrictEqual([]);
  });

  it("fails a mention linked anywhere but its entry", () => {
    const failures = findCrossLinkFailures({
      entryPoints,
      pages: [
        runPage,
        {
          slug: "iterations",
          section: "Learn",
          markdown:
            "# Iterations\n\n[`run()` and `RunOptions`](./run.md) and [`run()`](./run.md#runoptions)\n",
        },
      ],
    });
    expect(failures).toStrictEqual([
      {
        page: "iterations",
        line: 3,
        message: "`run()` does not link to its Reference entry",
      },
      {
        page: "iterations",
        line: 3,
        message: "`RunOptions` does not link to its Reference entry",
      },
      {
        page: "iterations",
        line: 3,
        message: "`run()` does not link to its Reference entry",
      },
    ]);
  });

  it("ignores mentions in headings and code blocks, and inline code that names no export", () => {
    const failures = findCrossLinkFailures({
      entryPoints,
      pages: [
        runPage,
        {
          slug: "iterations",
          section: "Learn",
          markdown: [
            "# `run()`",
            "",
            "## Calling `run()`",
            "",
            "```ts",
            "`run()`",
            "```",
            "",
            "~~~md",
            "Call `RunOptions`.",
            "~~~",
            "",
            "Pass `run(options)` or `runAll()` to `sandcastle`.",
          ].join("\n"),
        },
      ],
    });
    expect(failures).toStrictEqual([]);
  });

  it("checks the Quick start and Guides too, and skips deprecated exports", () => {
    const failures = findCrossLinkFailures({
      entryPoints: [
        ...entryPoints,
        {
          subpath: "./sandboxes/docker",
          report: report(
            "// @public\nexport const docker: () => void;",
            "// @public @deprecated\nexport const interactive: () => void;",
          ),
        },
      ],
      pages: [
        runPage,
        {
          slug: "getting-started",
          section: "Quick start",
          markdown: "# Start\n\nUse `docker()`, not `interactive()`.\n",
        },
        {
          slug: "docker",
          section: "Guides",
          markdown: "# Docker\n\nUse `RunOptions`.\n",
        },
        { slug: "iterations", section: "Learn", markdown: "# Iterations\n" },
      ],
    });
    expect(failures).toStrictEqual([
      {
        page: "getting-started",
        line: 3,
        message: "`docker()` does not link to its Reference entry",
      },
      {
        page: "docker",
        line: 3,
        message: "`RunOptions` does not link to its Reference entry",
      },
    ]);
  });

  it("fails a Reference entry with no link to a Learn page, counting links in its sub-entries", () => {
    const failures = findCrossLinkFailures({
      entryPoints,
      pages: [
        {
          slug: "run",
          section: "Reference",
          markdown: [
            "# Run",
            "",
            "## `run()`",
            "",
            "Runs an agent, as [the docker guide](./docker.md) and [`RunOptions`](#runoptions) show.",
            "",
            "## `RunOptions`",
            "",
            "```ts",
            "// [Iterations](./iterations.md)",
            "```",
            "",
            "### `maxIterations`",
            "",
            "See [Iterations](./iterations.md#loop).",
          ].join("\n"),
        },
        { slug: "iterations", section: "Learn", markdown: "# Iterations\n" },
        { slug: "docker", section: "Guides", markdown: "# Docker\n" },
      ],
    });
    expect(failures).toStrictEqual([
      {
        page: "run",
        line: 3,
        message: "the entry `run()` links to no Learn page",
      },
    ]);
  });
});

describe("compareWithAllowlist", () => {
  const failure = (line: number) => ({
    page: "iterations",
    line,
    message: "`run()` does not link to its Reference entry",
  });

  it("passes when each page's count is exactly its allowlisted count", () => {
    expect(
      compareWithAllowlist([failure(3), failure(5)], { iterations: 2 }),
    ).toStrictEqual([]);
  });

  it("fails when a page's count rises, naming each failure's page and line", () => {
    expect(
      compareWithAllowlist([failure(3), failure(5)], { iterations: 1 }),
    ).toStrictEqual([
      "iterations.md:3: `run()` does not link to its Reference entry (2 failures on iterations.md, the allowlist allows 1)",
      "iterations.md:5: `run()` does not link to its Reference entry (2 failures on iterations.md, the allowlist allows 1)",
    ]);
  });

  it("fails when a page's count is higher than needed, so the allowlist only shrinks", () => {
    expect(
      compareWithAllowlist([failure(3)], { iterations: 2, hooks: 1 }),
    ).toStrictEqual([
      "hooks.md has 0 cross-link failures, but the allowlist allows 1: lower it to 0",
      "iterations.md has 1 cross-link failures, but the allowlist allows 2: lower it to 1",
    ]);
  });
});

describe("the docs", () => {
  it("reads the toc's off-menu pages as Guides", async () => {
    const { pages } = await Effect.runPromise(
      readCrossLinkInput.pipe(Effect.provide(NodeFileSystem.layer)),
    );
    const offMenu = pages.filter(({ slug }) => slug.startsWith("guide-codex-"));
    expect(offMenu.map(({ slug }) => slug)).toContain("guide-codex-e2b");
    expect(new Set(offMenu.map(({ section }) => section))).toStrictEqual(
      new Set(["Guides"]),
    );
  });

  it("link every export mention to its entry, and every entry to Learn, but for the allowlist", async () => {
    const [input, allowlist] = await Effect.runPromise(
      Effect.all([readCrossLinkInput, readAllowlist]).pipe(
        Effect.provide(NodeFileSystem.layer),
      ),
    );
    expect(
      compareWithAllowlist(findCrossLinkFailures(input), allowlist),
    ).toStrictEqual([]);
  });
});
