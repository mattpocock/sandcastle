// The Reference coverage check, both ways: every public export, CLI command
// and flag, config directory file and environment variable has an entry, and
// every entry names one of them. An entry is a heading on a page in the toc's
// Reference group whose anchor is the name. The core is in
// docs-reference-coverage-gaps.ts, -sources.ts and -compare.ts; this file
// reads the repo.
//
// - Exports come from the API reports under api-report/ (kept current by
//   `npm run api:report -- --check`); deprecated ones need no entry. Each
//   sandbox entry point has its own Reference page, so two entry points can
//   export one name.
// - CLI commands and flags come from the CLI definition (src/cli.ts). A flag's
//   entry sits under its command's heading.
// - The config directory is what init writes, found by scaffolding, plus
//   what the `.gitignore` it writes names (`.env`, `logs/`, `worktrees/`).
// - Environment variables are those the env examples init writes declare,
//   plus those a sandbox provider reads (src/sandboxes/hostEnv.ts).
//
// Today's gaps are allowlisted in docs-reference-coverage-allowlist.json. The
// test in docs-reference-coverage.test.ts fails on a gap the allowlist lacks,
// and on a name it holds that is no longer a gap, so the list only shrinks.
//
//   npm run docs:coverage -- --write   rewrite the allowlist from today's gaps

import path from "node:path";
import { FileSystem } from "@effect/platform";
import { NodeContext, NodeRuntime } from "@effect/platform-node";
import { Effect } from "effect";
import { z } from "zod";
import {
  listAgents,
  listIssueTrackers,
  listSandboxProviders,
  listTemplates,
  scaffold,
} from "../src/InitService.ts";
import type {
  AgentEntry,
  IssueTrackerEntry,
  SandboxProviderEntry,
} from "../src/InitService.ts";
import { sandcastle } from "../src/cli.ts";
import { SANDBOX_PROVIDER_HOST_ENV } from "../src/sandboxes/hostEnv.ts";
import {
  findCoverageGaps,
  referencePageOf,
} from "./docs-reference-coverage-gaps.ts";
import type {
  CoverageGaps,
  CoverageInput,
  EntryPoint,
} from "./docs-reference-coverage-gaps.ts";
import {
  cliCommandsOf,
  configDirectoryOf,
  declaredVariables,
} from "./docs-reference-coverage-sources.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const ALLOWLIST = path.join(
  import.meta.dirname,
  "docs-reference-coverage-allowlist.json",
);

const PackageJson = z.object({ exports: z.record(z.string(), z.unknown()) });
const Toc = z.object({
  groups: z.array(z.object({ title: z.string(), pages: z.array(z.string()) })),
});
const Gaps = z.object({
  missing: z.record(z.string(), z.array(z.string())),
  stale: z.record(z.string(), z.array(z.string())),
});

/** A file's text, parsed as JSON by a schema. */
const readJson = <A>(schema: z.ZodType<A>, file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return schema.parse(JSON.parse(yield* fs.readFileString(file)));
  });

/** The files of one `.sandcastle/` that init scaffolds, and its `.gitignore`. */
const scaffoldFiles = (options: {
  readonly agent: AgentEntry;
  readonly templateName?: string;
  readonly sandboxProvider?: SandboxProviderEntry;
  readonly issueTracker?: IssueTrackerEntry;
  /** Scaffold into an ESM package, where the main file is `main.ts`. */
  readonly esm?: boolean;
}) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const repoDir = yield* fs.makeTempDirectoryScoped({
        prefix: "docs-coverage-init-",
      });
      if (options.esm === true) {
        yield* fs.writeFileString(
          path.join(repoDir, "package.json"),
          JSON.stringify({ type: "module" }),
        );
      }
      yield* scaffold(repoDir, {
        ...options,
        model: options.agent.defaultModel,
      });
      const configDir = path.join(repoDir, ".sandcastle");
      return {
        files: yield* fs.readDirectory(configDir),
        gitignore: yield* fs.readFileString(path.join(configDir, ".gitignore")),
      };
    }),
  );

/**
 * The config directory: what init writes, scaffolding once per template,
 * sandbox provider, issue tracker and main file name (each choice changes
 * the files on its own), plus what its `.gitignore` names.
 */
const readConfigDirectory = Effect.gen(function* () {
  const [agent] = listAgents();
  if (agent === undefined) {
    return yield* Effect.dieMessage("init lists no agents");
  }
  const scaffolds = yield* Effect.all(
    [
      scaffoldFiles({ agent, esm: true }),
      ...listTemplates().map(({ name }) =>
        scaffoldFiles({ agent, templateName: name }),
      ),
      ...listSandboxProviders().map((sandboxProvider) =>
        scaffoldFiles({ agent, sandboxProvider }),
      ),
      ...listIssueTrackers().map((issueTracker) =>
        scaffoldFiles({ agent, issueTracker }),
      ),
    ],
    { concurrency: "unbounded" },
  );
  return configDirectoryOf(
    scaffolds.map(({ files }) => files),
    scaffolds.map(({ gitignore }) => gitignore).join("\n"),
  );
});

/**
 * Every variable the env examples init writes declare, for any agent or
 * issue tracker, and every host variable a sandbox provider reads.
 */
const readEnvironmentVariables = (): string[] => [
  ...new Set([
    ...[...listAgents(), ...listIssueTrackers()].flatMap(({ envExample }) =>
      declaredVariables(envExample),
    ),
    ...Object.values(SANDBOX_PROVIDER_HOST_ENV).flat(),
  ]),
];

/** This repo's entry points with their API reports. */
export const readEntryPoints: Effect.Effect<
  EntryPoint[],
  unknown,
  FileSystem.FileSystem
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pkg = yield* readJson(PackageJson, path.join(ROOT, "package.json"));
  return yield* Effect.all(
    Object.keys(pkg.exports).map((subpath) =>
      Effect.map(
        fs.readFileString(
          path.join(
            ROOT,
            "api-report",
            `${subpath === "." ? "index" : referencePageOf(subpath)}.api.md`,
          ),
        ),
        (report) => ({ subpath, report }),
      ),
    ),
  );
});

/** The pages in the toc's Reference group. */
const readReferencePages = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const guide = path.join(ROOT, "docs", "guide");
  const toc = yield* readJson(Toc, path.join(guide, "toc.json"));
  const slugs = toc.groups
    .filter(({ title }) => title === "Reference")
    .flatMap(({ pages }) => pages);
  return yield* Effect.all(
    slugs.map((slug) =>
      Effect.map(
        fs.readFileString(path.join(guide, `${slug}.md`)),
        (markdown) => ({
          slug,
          markdown,
        }),
      ),
    ),
  );
});

/** Everything in this repo that needs a Reference entry, and its Reference pages. */
export const readCoverageInput: Effect.Effect<
  CoverageInput,
  unknown,
  FileSystem.FileSystem
> = Effect.all({
  entryPoints: readEntryPoints,
  referencePages: readReferencePages,
  cli: Effect.sync(() => cliCommandsOf(sandcastle)),
  configDirectory: readConfigDirectory,
  environmentVariables: Effect.sync(readEnvironmentVariables),
});

/** The committed allowlist of today's gaps. */
export const readAllowlist: Effect.Effect<
  CoverageGaps,
  unknown,
  FileSystem.FileSystem
> = readJson(Gaps, ALLOWLIST);

if (process.argv[1] === import.meta.filename) {
  if (!process.argv.includes("--write")) {
    throw new Error("usage: npm run docs:coverage -- --write");
  }
  NodeRuntime.runMain(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const gaps = findCoverageGaps(yield* readCoverageInput);
      yield* fs.writeFileString(
        ALLOWLIST,
        `${JSON.stringify(gaps, null, 2)}\n`,
      );
    }).pipe(Effect.provide(NodeContext.layer)),
  );
}
