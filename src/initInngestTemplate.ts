import { FileSystem } from "@effect/platform";
import { Effect, pipe, Schema } from "effect";
import type { Option } from "effect";
import { dirname, join } from "node:path";
import { styleText } from "node:util";
import { spinner, status, text } from "./cliTerminal.js";
import { InitError } from "./InitError.js";
import { VERSION } from "./util/version.js";

// The inngest template is a whole app, not a main file: init copies its
// directory into a new one, and writes its package.json from template.json.

/** The directory `init --template inngest` creates, in the current one. */
export const INNGEST_DIRECTORY = "sandcastle-inngest";

/** Template files stored under another name, so npm packs them. */
const RENAMED: Readonly<Record<string, string>> = {
  "env.example": ".env.example",
};

/** Read by init, not copied. */
const MANIFEST = "template.json";

const GITIGNORE = `node_modules/
.env
.vercel/
`;

const Dependencies = Schema.Record({
  key: Schema.String,
  value: Schema.String,
});

/** The app's package.json, minus the Sandcastle version init pins it to. */
const Package = Schema.Struct({
  name: Schema.String,
  private: Schema.Boolean,
  type: Schema.Literal("module"),
  scripts: Dependencies,
  dependencies: Dependencies,
  devDependencies: Dependencies,
});

const Manifest = Schema.parseJson(Schema.Struct({ package: Package }));
const PackageJson = Schema.parseJson(Package, { space: 2 });

const toInitError = (e: { readonly message: string }): InitError =>
  new InitError({ message: e.message });

/** The app's package.json, with `@ai-hero/sandcastle` pinned to this version. */
const renderPackageJson = (
  templateDir: string,
): Effect.Effect<string, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const manifest = yield* fs
      .readFileString(join(templateDir, MANIFEST))
      .pipe(
        Effect.flatMap(Schema.decodeUnknown(Manifest)),
        Effect.mapError(toInitError),
      );
    const { package: pkg } = manifest;
    const encoded = yield* Schema.encode(PackageJson)({
      ...pkg,
      dependencies: { "@ai-hero/sandcastle": VERSION, ...pkg.dependencies },
    }).pipe(Effect.mapError(toInitError));
    return `${encoded}\n`;
  });

/** Every file in the template, relative to it, except the manifest. */
const templateFiles = (
  templateDir: string,
): Effect.Effect<readonly string[], InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const entries = yield* fs
      .readDirectory(templateDir, { recursive: true })
      .pipe(Effect.mapError(toInitError));
    const isFile = (entry: string) =>
      fs.stat(join(templateDir, entry)).pipe(
        Effect.map((info) => info.type === "File"),
        Effect.mapError(toInitError),
      );
    const files = yield* pipe(entries, Effect.filter(isFile));
    return files.filter((file) => file !== MANIFEST);
  });

/** Copies one template file into the app, under its scaffolded name. */
const copyTemplateFile = (
  templateDir: string,
  appDir: string,
  file: string,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const name = RENAMED[file.replaceAll("\\", "/")] ?? file;
    const destination = join(appDir, name);
    yield* fs
      .makeDirectory(dirname(destination), { recursive: true })
      .pipe(Effect.mapError(toInitError));
    yield* fs
      .copyFile(join(templateDir, file), destination)
      .pipe(Effect.mapError(toInitError));
  });

/**
 * Scaffolds the inngest template into `sandcastle-inngest/` in `cwd`: the
 * app, its tests, its README, `.env.example`, `.gitignore`, and a
 * package.json that pins this version of Sandcastle. Fails, writing nothing,
 * when the directory already exists.
 */
export const scaffoldInngest = (
  cwd: string,
): Effect.Effect<
  { readonly directory: string },
  InitError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const templateDir = join(import.meta.dirname, "templates", "inngest");
    const appDir = join(cwd, INNGEST_DIRECTORY);
    const exists = yield* fs.exists(appDir).pipe(Effect.mapError(toInitError));
    if (exists) {
      return yield* new InitError({
        message: `${INNGEST_DIRECTORY}/ already exists. Remove it first if you want to scaffold the inngest template again.`,
      });
    }
    // Read everything before the first write.
    const packageJson = yield* renderPackageJson(templateDir);
    const files = yield* templateFiles(templateDir);
    yield* fs.makeDirectory(appDir).pipe(Effect.mapError(toInitError));
    yield* Effect.forEach(
      files,
      (file) => copyTemplateFile(templateDir, appDir, file),
      { concurrency: "unbounded", discard: true },
    );
    yield* Effect.all(
      [
        fs.writeFileString(join(appDir, "package.json"), packageJson),
        fs.writeFileString(join(appDir, ".gitignore"), GITIGNORE),
      ].map((write) => write.pipe(Effect.mapError(toInitError))),
      { concurrency: "unbounded", discard: true },
    );
    return { directory: INNGEST_DIRECTORY };
  });

/** What to do after scaffolding the inngest template. */
export const inngestNextStepsLines = (directory: string): string[] => [
  "Next steps:",
  `1. \`cd ${directory}\` and \`npm install\``,
  "2. Copy .env.example to .env and fill it in: README.md says where each key comes from",
  "3. `npm test` runs the function on Sandcastle's fake sandbox: no accounts needed",
  "4. `npm run dev`, and `npm run dev:inngest` in a second terminal, to run it locally",
  "5. Deploy it to Vercel and connect it to Inngest, as README.md describes",
];

/** The flags the blank template takes and the inngest one doesn't. */
export interface BlankOnlyFlags {
  readonly agent: Option.Option<string>;
  readonly model: Option.Option<string>;
  readonly sandbox: Option.Option<string>;
}

/**
 * `init --template inngest`: no prompts, since the app's agent and provider
 * are lines in its source. Fails, writing nothing, on a flag that only the
 * blank template takes.
 */
export const initInngest = (
  flags: BlankOnlyFlags,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const given = [
      ...(flags.agent._tag === "Some" ? ["--agent"] : []),
      ...(flags.model._tag === "Some" ? ["--model"] : []),
      ...(flags.sandbox._tag === "Some" ? ["--sandbox"] : []),
    ];
    if (given.length > 0) {
      return yield* new InitError({
        message: `The inngest template takes no ${given.join(", ")}: it runs Claude Code on Daytona, and you change either in ${INNGEST_DIRECTORY}/src/index.ts.`,
      });
    }
    const { directory } = yield* spinner(
      `Scaffolding ${INNGEST_DIRECTORY}/...`,
      scaffoldInngest(process.cwd()),
    );
    yield* status("Init complete!", "success");
    for (const [i, line] of inngestNextStepsLines(directory).entries()) {
      yield* text(i === 0 ? line : styleText("dim", line));
    }
  });
