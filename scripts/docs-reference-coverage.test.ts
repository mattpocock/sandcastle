import { Command, Options } from "@effect/cli";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { NodeFileSystem } from "@effect/platform-node";
import { compareWithAllowlist } from "./docs-reference-coverage-compare.ts";
import { findCoverageGaps } from "./docs-reference-coverage-gaps.ts";
import {
  cliCommandsOf,
  configDirectoryOf,
  declaredVariables,
} from "./docs-reference-coverage-sources.ts";
import { readAllowlist, readCoverageInput } from "./docs-reference-coverage.ts";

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

describe("findCoverageGaps, for the CLI", () => {
  const cli = [
    { name: "sandcastle", flags: [], group: true },
    { name: "sandcastle init", flags: ["--agent", "--template"] },
    { name: "sandcastle docker", flags: [], group: true },
    { name: "sandcastle docker build-image", flags: ["--image-name"] },
  ];
  const gapsOf = (markdown: string) =>
    findCoverageGaps({
      entryPoints: [{ subpath: ".", report: report() }],
      referencePages: [{ slug: "cli", markdown }],
      cli,
    });

  it("names a runnable command with no entry, and a flag with no entry under its command", () => {
    expect(
      gapsOf("# CLI\n\n## `sandcastle init`\n\n### `--agent`\n"),
    ).toStrictEqual({
      missing: {
        cli: [
          "sandcastle docker build-image",
          "sandcastle docker build-image --image-name",
          "sandcastle init --template",
        ],
      },
      stale: {},
    });
  });

  it("does not take a flag heading under another command as the flag's entry", () => {
    expect(
      gapsOf(
        [
          "# CLI",
          "## `sandcastle init`",
          "### `--agent`",
          "### `--template`",
          "## `sandcastle docker build-image`",
          "### `--agent`",
          "## Notes",
          "### `--image-name`",
        ].join("\n\n"),
      ),
    ).toStrictEqual({
      missing: { cli: ["sandcastle docker build-image --image-name"] },
      stale: { cli: ["agent-1", "image-name", "notes"] },
    });
  });

  it("takes a flag's entry under each command that has it, though the site numbers the repeats", () => {
    expect(
      findCoverageGaps({
        entryPoints: [{ subpath: ".", report: report() }],
        referencePages: [
          {
            slug: "cli",
            markdown: [
              "# CLI",
              "## `sandcastle docker build-image`",
              "### `--image-name`",
              "## `sandcastle docker remove-image`",
              "### `--image-name`",
            ].join("\n\n"),
          },
        ],
        cli: [
          { name: "sandcastle docker build-image", flags: ["--image-name"] },
          { name: "sandcastle docker remove-image", flags: ["--image-name"] },
        ],
      }),
    ).toStrictEqual({ missing: {}, stale: {} });
  });

  it("names an entry for a command or flag the CLI no longer has", () => {
    expect(
      gapsOf(
        [
          "# CLI",
          "## `sandcastle init`",
          "### `--agent`",
          "### `--template`",
          "### `--force`",
          "## `sandcastle docker`",
          "### `sandcastle docker build-image`",
          "#### `--image-name`",
          "### `sandcastle docker prune`",
        ].join("\n\n"),
      ),
    ).toStrictEqual({
      missing: {},
      stale: { cli: ["force", "sandcastle-docker-prune"] },
    });
  });
});

describe("findCoverageGaps, for the config directory and environment variables", () => {
  const gapsOf = (markdown: string) =>
    findCoverageGaps({
      entryPoints: [{ subpath: ".", report: report() }],
      referencePages: [{ slug: "config", markdown }],
      configDirectory: [".sandcastle/.env", ".sandcastle/logs/"],
      environmentVariables: ["ANTHROPIC_API_KEY", "GH_TOKEN"],
    });

  it("names a config directory file or environment variable with no entry", () => {
    expect(
      gapsOf("# Config\n\n## `.sandcastle/.env`\n\n### `GH_TOKEN`\n"),
    ).toStrictEqual({
      missing: {
        "config-directory": [".sandcastle/logs/"],
        "environment-variables": ["ANTHROPIC_API_KEY"],
      },
      stale: {},
    });
  });

  it("names an entry for a file or variable that is gone", () => {
    expect(
      gapsOf(
        [
          "# Config",
          "## `.sandcastle/.env`",
          "## `.sandcastle/logs/`",
          "## `.sandcastle/cache/`",
          "## `ANTHROPIC_API_KEY`",
          "## `GH_TOKEN`",
          "## `OPENAI_API_KEY`",
        ].join("\n\n"),
      ),
    ).toStrictEqual({
      missing: {},
      stale: { config: ["openai-api-key", "sandcastlecache"] },
    });
  });
});

describe("configDirectoryOf", () => {
  it("lists the files init writes, and what the .gitignore it writes keeps out of git", () => {
    expect(
      configDirectoryOf(
        [
          [".gitignore", "main.mts", "prompt.md"],
          [".gitignore", "main.ts", "prompt.md"],
        ],
        "# ignored by git\n.env\nlogs/\n\nworktrees/\n",
      ),
    ).toStrictEqual([
      ".sandcastle/.env",
      ".sandcastle/.gitignore",
      ".sandcastle/logs/",
      ".sandcastle/main.mts",
      ".sandcastle/main.ts",
      ".sandcastle/prompt.md",
      ".sandcastle/worktrees/",
    ]);
  });
});

describe("declaredVariables", () => {
  it("lists the variables an env example declares, set or commented out, not ones its comments mention", () => {
    expect(
      declaredVariables(
        [
          "# Copilot CLI reads COPILOT_GITHUB_TOKEN first, then GH_TOKEN",
          "CLAUDE_CODE_OAUTH_TOKEN=",
          "# Or use an API key instead, uncomment and fill in:",
          "# ANTHROPIC_API_KEY=",
          "GH_HOST=github.com",
          "# TODO: add any env vars your tracker needs (e.g. TOKEN=abc)",
        ].join("\n"),
      ),
    ).toStrictEqual([
      "CLAUDE_CODE_OAUTH_TOKEN",
      "ANTHROPIC_API_KEY",
      "GH_HOST",
    ]);
  });
});

describe("cliCommandsOf", () => {
  it("lists every command in a CLI definition, with its flags", () => {
    const noop = () => Effect.void;
    const imageName = Options.text("image-name").pipe(Options.optional);
    const definition = Command.make("tool", {}, noop).pipe(
      Command.withSubcommands([
        Command.make(
          "init",
          {
            agent: Options.text("agent").pipe(
              Options.withAlias("a"),
              Options.optional,
            ),
            yes: Options.boolean("yes"),
            mode: Options.choice("mode", ["fast", "slow"]).pipe(
              Options.withDefault("fast"),
            ),
          },
          noop,
        ),
        Command.make("docker", {}, noop).pipe(
          Command.withSubcommands([
            Command.make("build", { imageName }, noop),
            Command.make("remove", { imageName }, noop),
          ]),
        ),
      ]),
    );
    expect(cliCommandsOf(definition)).toStrictEqual([
      { name: "tool", flags: [], group: true },
      { name: "tool init", flags: ["--agent", "--yes", "--mode"] },
      { name: "tool docker", flags: [], group: true },
      { name: "tool docker build", flags: ["--image-name"] },
      { name: "tool docker remove", flags: ["--image-name"] },
    ]);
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
      "run.md#runall is a Reference entry, but names no export of its entry point, CLI command or flag, config directory file or environment variable",
    ]);
  });

  it("names a config directory file or environment variable with no entry", () => {
    const gaps = {
      missing: {
        "config-directory": [".sandcastle/logs/"],
        "environment-variables": ["GH_TOKEN"],
      },
      stale: {},
    };
    expect(
      compareWithAllowlist(gaps, { missing: {}, stale: {} }),
    ).toStrictEqual([
      "the config directory holds `.sandcastle/logs/`, which has no Reference entry",
      "`GH_TOKEN` is an environment variable with no Reference entry",
    ]);
  });

  it("names a CLI command or flag with no entry", () => {
    const gaps = {
      missing: { cli: ["sandcastle init", "sandcastle init --agent"] },
      stale: {},
    };
    expect(
      compareWithAllowlist(gaps, { missing: {}, stale: {} }),
    ).toStrictEqual([
      "the CLI has `sandcastle init`, which has no Reference entry",
      "the CLI has `sandcastle init --agent`, which has no Reference entry under its command's",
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
  it("cover every export, CLI command and flag, config directory file and environment variable in Reference, both ways, but for the allowlist", async () => {
    const [input, allowlist] = await Effect.runPromise(
      Effect.all([readCoverageInput, readAllowlist]).pipe(
        Effect.provide(NodeFileSystem.layer),
      ),
    );
    expect(
      compareWithAllowlist(findCoverageGaps(input), allowlist),
    ).toStrictEqual([]);
  });
});
