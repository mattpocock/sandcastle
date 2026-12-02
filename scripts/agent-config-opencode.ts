// The OpenCode source: `Config` in the `v2` export of `@opencode-ai/sdk`, a
// type generated from the same schema `opencode.ai/config.json` serves. The
// root export's older `Config` lacks current keys such as `shell`,
// `default_agent` and `compaction`. The SDK is published at the version of the
// `opencode-ai` CLI it belongs to, so the package version is the CLI version.
//
// The SDK is never a dependency: its tarball is downloaded and verified, then
// `Config` and every declaration it references are copied out of
// `dist/v2/gen/types.gen.d.ts`, upstream's doc comments included, into one
// file that imports nothing.

import ts from "typescript";
import { z } from "zod";
import {
  npmLatest,
  npmTarballUrl,
  readTarballFile,
} from "./agent-config-npm.ts";
import type { AgentConfigSource, ResolvedPin } from "./agent-config-source.ts";

const PACKAGE = "@opencode-ai/sdk";
const TYPES_FILE = "package/dist/v2/gen/types.gen.d.ts";
const UPSTREAM_ROOT = "Config";
/** The root type's name in the generated file. */
const ROOT_TYPE = "OpenCodeSdkConfig";

const Entry = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  integrity: z.string().regex(/^sha(?:256|384|512)-/u),
});

type Declaration = ts.TypeAliasDeclaration | ts.InterfaceDeclaration;

const isDeclaration = (node: ts.Node): node is Declaration =>
  ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node);

/** The names of the types `node` refers to. */
const referencedNames = (node: ts.Node): Set<string> => {
  const names = new Set<string>();
  const visit = (child: ts.Node): void => {
    if (ts.isTypeReferenceNode(child)) {
      let name = child.typeName;
      while (ts.isQualifiedName(name)) name = name.left;
      names.add(name.text);
    }
    if (ts.isExpressionWithTypeArguments(child)) {
      names.add(child.expression.getText());
    }
    ts.forEachChild(child, visit);
  };
  ts.forEachChild(node, visit);
  return names;
};

/** TypeScript's own global types, which need no copying. */
const BUILTINS = new Set(["Array", "Record", "Partial", "Readonly"]);

/**
 * `root` and every declaration it reaches, in source order, as source text
 * with their doc comments. The root is renamed to `rootName`. Throws on a
 * reference to anything that isn't declared in the file.
 */
export const extractDeclarations = (
  source: string,
  root: string,
  rootName: string,
): string => {
  const file = ts.createSourceFile(
    "types.d.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const declared = new Map<string, Declaration>();
  for (const statement of file.statements) {
    if (isDeclaration(statement)) declared.set(statement.name.text, statement);
  }
  const reached = new Set<Declaration>();
  const reach = (name: string): void => {
    const declaration = declared.get(name);
    if (declaration === undefined) {
      if (BUILTINS.has(name)) return;
      throw new Error(
        `${name} is referenced but not declared in ${TYPES_FILE}`,
      );
    }
    if (reached.has(declaration)) return;
    reached.add(declaration);
    const own = new Set(declaration.typeParameters?.map((p) => p.name.text));
    for (const ref of referencedNames(declaration))
      if (!own.has(ref)) reach(ref);
  };
  reach(root);
  return [...reached]
    .toSorted((a, b) => a.pos - b.pos)
    .map((declaration) => {
      const docs = ts
        .getJSDocCommentsAndTags(declaration)
        .filter((doc) => ts.isJSDoc(doc))
        .map((doc) => doc.getText(file));
      const name = declaration.name.text;
      const text =
        name === root
          ? `${source.slice(declaration.getStart(file), declaration.name.getStart(file))}${rootName}${source.slice(declaration.name.end, declaration.end)}`
          : declaration.getText(file);
      return [...docs, text.replace(/^export declare /u, "export ")].join("\n");
    })
    .join("\n");
};

export const opencodeSource: AgentConfigSource = {
  id: "opencode",
  agent: "OpenCode",
  option: "opencode({ config })",
  publicType: "OpenCodeConfig",
  artifactName: PACKAGE,
  outFile: "src/generated/openCodeConfig.ts",

  resolve: (entry: unknown): ResolvedPin => {
    const { version, integrity } = Entry.parse(entry);
    return {
      version,
      integrity,
      artifactUrl: npmTarballUrl(PACKAGE, version),
      releaseUrl: `https://www.npmjs.com/package/${PACKAGE}/v/${version}`,
    };
  },

  extract: async (artifact, pin) => {
    const types = new TextDecoder().decode(
      readTarballFile(artifact, TYPES_FILE),
    );
    return {
      code: extractDeclarations(types, UPSTREAM_ROOT, ROOT_TYPE),
      cliVersion: pin.version,
    };
  },

  latest: async (net) => npmLatest(net, PACKAGE),
};
