import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import allowlist from "./docs-examples-allowlist.json" with { type: "json" };
import { checkExamples, compareWithAllowlist } from "./docs-examples.ts";

const root = path.resolve(import.meta.dirname, "..");
/** Each check runs the compiler, which is slow beside the rest of the suite. */
const compiles = { timeout: 60_000 };

/** The user docs: the README and every guide page. */
const userDocs = [
  "README.md",
  ...readdirSync(path.join(root, "docs", "guide"))
    .filter((file) => file.endsWith(".md"))
    .toSorted()
    .map((file) => `docs/guide/${file}`),
];

describe("the user docs' TypeScript examples", compiles, () => {
  it("type-check against the source, but for the allowlisted blocks", async () => {
    const failures = await checkExamples(
      userDocs.map((file) => ({
        file,
        markdown: readFileSync(path.join(root, file), "utf8"),
      })),
    );
    expect(compareWithAllowlist(failures, allowlist)).toStrictEqual([]);
  });
});

const ts = (code: string) => ["```ts", code, "```"].join("\n");

describe("checkExamples", compiles, () => {
  it("passes a block that imports from a subpath entry point", async () => {
    const markdown = ts(
      [
        'import { run } from "@ai-hero/sandcastle";',
        'import { docker } from "@ai-hero/sandcastle/sandboxes/docker";',
        "",
        "export const sandbox = docker();",
        "export const start = run;",
      ].join("\n"),
    );
    await expect(
      checkExamples([{ file: "docs/guide/a.md", markdown }]),
    ).resolves.toStrictEqual([]);
  });

  it("fails a block that uses a renamed export, naming the page and block", async () => {
    const markdown = [
      "# Page",
      "",
      "```bash",
      "npm i @ai-hero/sandcastle",
      "```",
      "",
      ts('import { runAgent } from "@ai-hero/sandcastle";\n\nrunAgent;'),
    ].join("\n");
    await expect(
      checkExamples([{ file: "docs/guide/b.md", markdown }]),
    ).resolves.toStrictEqual([
      {
        file: "docs/guide/b.md",
        block: 2,
        line: 7,
        reasons: [
          `line 8: TS2305 Module '"@ai-hero/sandcastle"' has no exported member 'runAgent'.`,
        ],
      },
    ]);
  });

  it("reports a type error even when another block has a syntax error", async () => {
    const markdown = [
      ts("export const a = ;"),
      ts("export const b: string = 1;"),
    ].join("\n");
    await expect(
      checkExamples([{ file: "docs/guide/g.md", markdown }]),
    ).resolves.toStrictEqual([
      {
        file: "docs/guide/g.md",
        block: 1,
        line: 1,
        reasons: ["line 2: TS1109 Expression expected."],
      },
      {
        file: "docs/guide/g.md",
        block: 2,
        line: 4,
        reasons: [
          "line 5: TS2322 Type 'number' is not assignable to type 'string'.",
        ],
      },
    ]);
  });

  it("passes a fold: the folded lines compile with the rest", async () => {
    const markdown = ts(
      [
        "// #region imports",
        'import { run } from "@ai-hero/sandcastle";',
        "// #endregion",
        "",
        "export const start = run;",
      ].join("\n"),
    );
    await expect(
      checkExamples([{ file: "docs/guide/c.md", markdown }]),
    ).resolves.toStrictEqual([]);
  });

  it("fails a fold that is never closed, or closed without opening", async () => {
    const markdown = [
      ts("// #region setup\nexport const a = 1;"),
      ts("export const b = 1;\n// #endregion"),
    ].join("\n\n");
    await expect(
      checkExamples([{ file: "docs/guide/d.md", markdown }]),
    ).resolves.toStrictEqual([
      {
        file: "docs/guide/d.md",
        block: 1,
        line: 1,
        reasons: ["line 2: `// #region` with no `// #endregion` after it"],
      },
      {
        file: "docs/guide/d.md",
        block: 2,
        line: 6,
        reasons: ["line 8: `// #endregion` with no `// #region` before it"],
      },
    ]);
  });

  it("fails a `// ...` gap, even when the rest compiles", async () => {
    const markdown = ts(
      "export const options = {\n  // ...\n  maxIterations: 3,\n};",
    );
    await expect(
      checkExamples([{ file: "docs/guide/e.md", markdown }]),
    ).resolves.toStrictEqual([
      {
        file: "docs/guide/e.md",
        block: 1,
        line: 1,
        reasons: ["line 3: a `// ...` gap: fold the hidden lines instead"],
      },
    ]);
  });

  it("skips blocks marked as not code, and fails a block with no language", async () => {
    const markdown = [
      "```bash\nnpx sandcastle init --oops\n```",
      "```text\nnot = typescript(\n```",
      "```\n.sandcastle/\n```",
    ].join("\n");
    await expect(
      checkExamples([{ file: "docs/guide/f.md", markdown }]),
    ).resolves.toStrictEqual([
      {
        file: "docs/guide/f.md",
        block: 3,
        line: 7,
        reasons: [
          "no language: mark it `ts`, or a non-code language such as `text`",
        ],
      },
    ]);
  });
});

describe("compareWithAllowlist", () => {
  const failure = (file: string, block: number) => ({
    file,
    block,
    line: block * 10,
    reasons: [`line ${block * 10 + 1}: TS2304 Cannot find name 'run'.`],
  });

  it("passes when each page fails exactly as many blocks as it allows", () => {
    expect(
      compareWithAllowlist([failure("a.md", 1), failure("a.md", 2)], {
        "a.md": 2,
      }),
    ).toStrictEqual([]);
  });

  it("fails when a page's count rises, listing its failing blocks", () => {
    expect(
      compareWithAllowlist([failure("a.md", 1), failure("b.md", 3)], {
        "a.md": 1,
      }),
    ).toStrictEqual([
      [
        "b.md: 1 failing TypeScript block, 0 allowed:",
        "  block 3 (line 30): line 31: TS2304 Cannot find name 'run'.",
      ].join("\n"),
    ]);
  });

  it("fails when the allowlist is higher than needed, so a fix lowers it", () => {
    expect(
      compareWithAllowlist([failure("a.md", 1)], { "a.md": 2, "gone.md": 1 }),
    ).toStrictEqual([
      "a.md: 1 failing TypeScript block, 2 allowed: lower its allowlist count to 1",
      "gone.md: 0 failing TypeScript blocks, 1 allowed: lower its allowlist count to 0",
    ]);
  });
});
