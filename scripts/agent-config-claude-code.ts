// The Claude Code source: `interface Settings` in the `sdk.d.ts` of a pinned
// `@anthropic-ai/claude-agent-sdk`. Upstream generates that interface from
// Claude Code's settings JSON schema; it ends in a `[k: string]: unknown`
// index signature, which stays. The SDK's package.json names the matching CLI
// in `claudeCodeVersion` (SDK 0.3.334 is Claude Code 2.1.334).
//
// The artifact is the npm tarball. The interface, plus every declaration in
// `sdk.d.ts` it references, is copied into one file that imports nothing.

import { gunzipSync } from "node:zlib";
import ts from "typescript";
import { z } from "zod";
import { npmLatest } from "./agent-config-npm.ts";
import type { AgentConfigSource, ResolvedPin } from "./agent-config-source.ts";

const PACKAGE = "@anthropic-ai/claude-agent-sdk";

const Entry = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  integrity: z.string().regex(/^sha(?:256|384|512)-/u),
});

const PackageJson = z.object({ claudeCodeVersion: z.string().min(1) });

/** The upstream interface, and its name in the generated file. */
const UPSTREAM_TYPE = "Settings";
const ROOT_TYPE = "ClaudeCodeSettingsJson";
const ROOT_DOC = `Claude Code's settings: \`interface ${UPSTREAM_TYPE}\` from ${PACKAGE}'s sdk.d.ts, which upstream generates from Claude Code's settings JSON schema.`;

/** The regular files of a (ustar) tar archive, by path. */
const untar = (tar: Uint8Array): Map<string, Uint8Array> => {
  const decoder = new TextDecoder();
  const field = (at: number, length: number): string =>
    decoder.decode(tar.subarray(at, at + length)).replace(/\0.*$/su, "");
  const files = new Map<string, Uint8Array>();
  let offset = 0;
  while (offset + 512 <= tar.length && tar[offset] !== 0) {
    const name = field(offset, 100);
    const size = Number.parseInt(field(offset + 124, 12).trim() || "0", 8);
    const type = field(offset + 156, 1);
    const prefix = field(offset + 345, 155);
    if (type === "0" || type === "") {
      const start = offset + 512;
      files.set(
        prefix === "" ? name : `${prefix}/${name}`,
        tar.subarray(start, start + size),
      );
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
};

const readFrom = (
  files: ReadonlyMap<string, Uint8Array>,
  file: string,
  pin: ResolvedPin,
): string => {
  const bytes = files.get(file);
  if (bytes === undefined) {
    throw new Error(`${pin.artifactUrl} has no ${file}`);
  }
  return new TextDecoder().decode(bytes);
};

/** A top-level declaration's name, when it declares a type. */
const typeName = (statement: ts.Statement): string | undefined =>
  ts.isInterfaceDeclaration(statement) ||
  ts.isTypeAliasDeclaration(statement) ||
  ts.isEnumDeclaration(statement)
    ? statement.name.text
    : undefined;

/** The file's top-level type declarations, by name. */
const typeDeclarations = (file: ts.SourceFile): Map<string, ts.Statement> =>
  new Map(
    file.statements.flatMap((statement): [string, ts.Statement][] => {
      const name = typeName(statement);
      return name === undefined ? [] : [[name, statement]];
    }),
  );

/** `root` and the names of every declaration it references, transitively. */
const referencedFrom = (
  declarations: ReadonlyMap<string, ts.Statement>,
  root: string,
): Set<string> => {
  const needed = new Set<string>();
  const visit = (name: string): void => {
    const declaration = declarations.get(name);
    if (declaration === undefined || needed.has(name)) return;
    needed.add(name);
    const walk = (node: ts.Node): void => {
      if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
        visit(node.typeName.text);
      }
      if (
        ts.isExpressionWithTypeArguments(node) &&
        ts.isIdentifier(node.expression)
      ) {
        visit(node.expression.text);
      }
      ts.forEachChild(node, walk);
    };
    walk(declaration);
  };
  visit(root);
  return needed;
};

/**
 * A declaration, exported (not `declare`d), with its doc comment. Upstream's
 * comment on the root says how to edit it upstream, so the root, renamed,
 * gets its own.
 */
const render = (file: ts.SourceFile, statement: ts.Statement): string => {
  const doc = statement
    .getFullText(file)
    .slice(0, statement.getStart(file) - statement.getFullStart())
    .trim();
  const body = statement
    .getText(file)
    .replace(/^(?:export\s+)?(?:declare\s+)?/u, "export ");
  if (typeName(statement) !== UPSTREAM_TYPE) {
    return doc === "" ? body : `${doc}\n${body}`;
  }
  const renamed = body.replace(
    new RegExp(`^export (interface|type) ${UPSTREAM_TYPE}\\b`, "u"),
    `export $1 ${ROOT_TYPE}`,
  );
  return `/** ${ROOT_DOC} */\n${renamed}`;
};

/** Upstream's `Settings`, renamed, and every type it references, in order. */
const closure = (dts: string): string => {
  const root = UPSTREAM_TYPE;
  const file = ts.createSourceFile("sdk.d.ts", dts, ts.ScriptTarget.Latest);
  const declarations = typeDeclarations(file);
  if (!declarations.has(root)) {
    throw new Error(`sdk.d.ts declares no type named ${root}`);
  }
  const needed = referencedFrom(declarations, root);
  return file.statements
    .filter((statement) => needed.has(typeName(statement) ?? ""))
    .map((statement) => render(file, statement))
    .join("\n\n");
};

export const claudeCodeSource: AgentConfigSource = {
  id: "claudeCode",
  agent: "Claude Code",
  option: "claudeCode({ settings })",
  publicType: "ClaudeCodeSettings",
  artifactName: PACKAGE,
  outFile: "src/generated/claudeCodeSettings.ts",

  resolve: (entry: unknown): ResolvedPin => {
    const { version, integrity } = Entry.parse(entry);
    return {
      version,
      integrity,
      artifactUrl: `https://registry.npmjs.org/${PACKAGE}/-/claude-agent-sdk-${version}.tgz`,
      releaseUrl: `https://www.npmjs.com/package/${PACKAGE}/v/${version}`,
    };
  },

  extract: async (artifact, pin) => {
    const files = untar(gunzipSync(artifact));
    const { claudeCodeVersion } = PackageJson.parse(
      JSON.parse(readFrom(files, "package/package.json", pin)),
    );
    const code = closure(readFrom(files, "package/sdk.d.ts", pin));
    return { code: `${code}\n`, cliVersion: claudeCodeVersion };
  },

  latest: async (net) => npmLatest(net, PACKAGE),
};
