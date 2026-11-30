import { describe, expect, it } from "vitest";
import {
  compareWithAllowlist,
  findCoverageGaps,
  readAllowlist,
  readCoverageInput,
} from "./docs-reference-coverage.ts";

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

describe("findCoverageGaps", () => {
  it("names an export with no entry, and its entry point", () => {
    const gaps = findCoverageGaps({
      entryPoints: [
        {
          subpath: ".",
          report: report(
            "// @public\nexport const run: () => void;",
            "// @public\nexport interface RunOptions {\n}",
          ),
        },
      ],
      referencePages: [{ slug: "run", markdown: "# Run\n\n## `run()`\n" }],
    });
    expect(gaps).toStrictEqual({ missing: { ".": ["RunOptions"] }, stale: {} });
  });

  it("names an entry that is not an export, and its page", () => {
    const gaps = findCoverageGaps({
      entryPoints: [
        {
          subpath: ".",
          report: report("// @public\nexport const run: () => void;"),
        },
      ],
      referencePages: [
        {
          slug: "run",
          markdown:
            "# Run\n\n## `run()`\n\n## `runAll()`\n\n```ts\n## not a heading\n```\n",
        },
      ],
    });
    expect(gaps).toStrictEqual({ missing: {}, stale: { run: ["runall"] } });
  });

  it("needs no entry for a deprecated export", () => {
    const gaps = findCoverageGaps({
      entryPoints: [
        {
          subpath: ".",
          report: report(
            "// @public @deprecated (undocumented)\nexport type AnySandboxProvider = SandboxProvider;",
            [
              '// Warning: (ae-forgotten-export) The symbol "Options" needs to be exported',
              "//",
              "// @public @deprecated",
              "export function interactive(options: Options): void;",
            ].join("\n"),
            "// @public\nexport function run(a: string): void;",
            "// @public\nexport function run(a: number): void;",
          ),
        },
      ],
      referencePages: [{ slug: "run", markdown: "# Run\n" }],
    });
    expect(gaps).toStrictEqual({ missing: { ".": ["run"] }, stale: {} });
  });

  it("needs no entry for a member, deprecated or not, only for its export", () => {
    const gaps = findCoverageGaps({
      entryPoints: [
        {
          subpath: ".",
          report: report(
            [
              "// @public",
              "export interface Sandbox {",
              "    // @deprecated (undocumented)",
              "    interactive(): Promise<void>;",
              "    run(): Promise<void>;",
              "}",
            ].join("\n"),
          ),
        },
      ],
      referencePages: [{ slug: "run", markdown: "# Run\n\n## `Sandbox`\n" }],
    });
    expect(gaps).toStrictEqual({ missing: {}, stale: {} });
  });

  it("tells two entry points' exports of one name apart by the page they sit on", () => {
    const sandbox = (name: string) =>
      report(
        "// @public\nexport const defaultImageName: (repoDir: string) => string;",
        `// @public\nexport const ${name}: () => SandboxProvider;`,
      );
    const gaps = findCoverageGaps({
      entryPoints: [
        {
          subpath: ".",
          report: report("// @public\nexport const run: () => void;"),
        },
        { subpath: "./sandboxes/docker", report: sandbox("docker") },
        { subpath: "./sandboxes/podman", report: sandbox("podman") },
      ],
      referencePages: [
        {
          slug: "run",
          markdown: "# Run\n\n## `run()`\n\n## `defaultImageName()`\n",
        },
        {
          slug: "sandboxes-docker",
          markdown:
            "# Docker\n\n## `docker()`\n\n## `defaultImageName()`\n\n## `run()`\n",
        },
        { slug: "sandboxes-podman", markdown: "# Podman\n\n## `podman()`\n" },
      ],
    });
    expect(gaps).toStrictEqual({
      missing: { "./sandboxes/podman": ["defaultImageName"] },
      stale: { run: ["defaultimagename"], "sandboxes-docker": ["run"] },
    });
  });
});

describe("compareWithAllowlist", () => {
  const allowlist = {
    missing: { ".": ["RunOptions"] },
    stale: { cli: ["init"] },
  };

  it("passes when the gaps are exactly the allowlist", () => {
    expect(compareWithAllowlist(allowlist, allowlist)).toStrictEqual([]);
  });

  it("fails on a new gap, naming the export and entry point, or the entry", () => {
    const gaps = {
      missing: { ".": ["RunOptions"], "./sandboxes/docker": ["DockerOptions"] },
      stale: { cli: ["init"], run: ["runall"] },
    };
    expect(compareWithAllowlist(gaps, allowlist)).toStrictEqual([
      "./sandboxes/docker exports DockerOptions, which has no Reference entry on sandboxes-docker.md",
      "run.md#runall is a Reference entry, but names no export of its entry point",
    ]);
  });

  it("fails on an allowlisted gap that is gone, so the allowlist only shrinks", () => {
    expect(
      compareWithAllowlist({ missing: {}, stale: {} }, allowlist),
    ).toStrictEqual([
      "RunOptions (.) is no longer missing an entry: remove it from the allowlist",
      "cli.md#init is no longer a stale entry: remove it from the allowlist",
    ]);
  });
});

describe("the docs", () => {
  it("cover every public export in Reference, both ways, but for the allowlist", async () => {
    const gaps = findCoverageGaps(await readCoverageInput());
    expect(compareWithAllowlist(gaps, await readAllowlist())).toStrictEqual([]);
  });
});
