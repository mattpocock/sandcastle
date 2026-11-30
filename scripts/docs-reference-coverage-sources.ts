// The names the Reference coverage check (docs-reference-coverage.ts) needs
// entries for, listed from the source: the exports in an API report, the
// CLI's commands and flags, the config directory's files, and the
// environment variables.

import { Options } from "@effect/cli";
import type { Usage } from "@effect/cli";
import { z } from "zod";

/** A CLI command, `sandcastle docker build-image`, and its flags, `--image-name`. */
export interface CliCommand {
  readonly name: string;
  readonly flags: readonly string[];
  /** True for a command that only groups subcommands, like `sandcastle docker`. */
  readonly group?: boolean;
}

const exportPattern =
  /^export (?:declare )?(?:abstract )?(?:const|let|function|class|interface|type|enum|namespace) (?<name>[\w$]+)/u;

/** A report's top-level export. */
export interface Export {
  readonly name: string;
  readonly deprecated: boolean;
}

/**
 * A report's top-level exports. An export is deprecated when the `// @public`
 * line in the comments just above it says `@deprecated`, on every overload.
 */
export const exportsOf = (report: string): Export[] => {
  const deprecatedByName = new Map<string, boolean>();
  let comments: string[] = [];
  for (const line of report.split("\n")) {
    if (line.startsWith("//")) {
      comments.push(line);
      continue;
    }
    const name = exportPattern.exec(line)?.groups?.name;
    if (name !== undefined) {
      const deprecated = comments.some((comment) =>
        /^\/\/ @\w+.*@deprecated\b/u.test(comment),
      );
      deprecatedByName.set(
        name,
        (deprecatedByName.get(name) ?? true) && deprecated,
      );
    }
    comments = [];
  }
  return [...deprecatedByName].map(([name, deprecated]) => ({
    name,
    deprecated,
  }));
};

/** The long names of the flags in a usage: `--image-name`, not `-i`. */
const flagsOf = (usage: Usage.Usage): string[] => {
  switch (usage._tag) {
    case "Named": {
      return usage.names.filter((name) => name.startsWith("--"));
    }
    case "Optional":
    case "Repeated": {
      return flagsOf(usage.usage);
    }
    case "Alternation":
    case "Concat": {
      return [...flagsOf(usage.left), ...flagsOf(usage.right)];
    }
    case "Empty":
    case "Mixed": {
      return [];
    }
  }
};

/** The shape of an `@effect/cli` command descriptor, which it doesn't export. */
type Descriptor =
  | {
      readonly _tag: "Standard";
      readonly name: string;
      readonly options: Options.Options<unknown>;
    }
  | { readonly _tag: "GetUserInput"; readonly name: string }
  | { readonly _tag: "Map"; readonly command: Descriptor }
  | {
      readonly _tag: "Subcommands";
      readonly parent: Descriptor;
      readonly children: readonly Descriptor[];
    };

const Descriptor: z.ZodType<Descriptor> = z.lazy(() =>
  z.union([
    z.object({
      _tag: z.literal("Standard"),
      name: z.string(),
      options: z.custom<Options.Options<unknown>>((value) =>
        Options.isOptions(value),
      ),
    }),
    z.object({ _tag: z.literal("GetUserInput"), name: z.string() }),
    z.object({ _tag: z.literal("Map"), command: Descriptor }),
    z.object({
      _tag: z.literal("Subcommands"),
      parent: Descriptor,
      children: z.array(Descriptor),
    }),
  ]),
);

/** A descriptor's commands, each named after the commands above it. */
const commandsOf = (descriptor: Descriptor, prefix: string): CliCommand[] => {
  switch (descriptor._tag) {
    case "Standard": {
      return [
        {
          name: `${prefix}${descriptor.name}`,
          flags: flagsOf(Options.getUsage(descriptor.options)),
        },
      ];
    }
    case "GetUserInput": {
      return [{ name: `${prefix}${descriptor.name}`, flags: [] }];
    }
    case "Map": {
      return commandsOf(descriptor.command, prefix);
    }
    case "Subcommands": {
      const [parent] = commandsOf(descriptor.parent, prefix);
      if (parent === undefined) {
        return [];
      }
      return [
        { name: parent.name, flags: parent.flags, group: true },
        ...descriptor.children.flatMap((child) =>
          commandsOf(child, `${parent.name} `),
        ),
      ];
    }
  }
};

/** Every command in a CLI definition, root first, with its flags. */
export const cliCommandsOf = (definition: {
  readonly descriptor: unknown;
}): CliCommand[] => commandsOf(Descriptor.parse(definition.descriptor), "");

/**
 * The variables an env example declares: each `NAME=` line, commented out
 * (`# NAME=`, an alternative to fill in) or not.
 */
export const declaredVariables = (envExample: string): string[] =>
  Array.from(
    envExample.matchAll(/^(?:#\s*)?(?<name>[A-Z][A-Z0-9_]*)=/gmu),
    ({ groups }) => groups?.name ?? "",
  );

/**
 * The config directory, from what init writes there (the files of each
 * scaffold) and what Sandcastle reads and writes there that its `.gitignore`
 * keeps out of git (`.env`, `logs/`, `worktrees/`). Directories end in `/`.
 */
export const configDirectoryOf = (
  scaffolds: readonly (readonly string[])[],
  gitignore: string,
): string[] =>
  [
    ...new Set([
      ...scaffolds.flat(),
      ...gitignore
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith("#")),
    ]),
  ]
    .toSorted((a, b) => a.localeCompare(b, "en"))
    .map((name) => `.sandcastle/${name}`);
