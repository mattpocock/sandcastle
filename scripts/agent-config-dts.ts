// Reading type declarations out of TypeScript source: copying a type and
// everything it references out of an upstream `.d.ts` (the npm sources), and
// listing a generated type's top-level keys (the refresh's PR body).
//
// The one place in our own code that imports `typescript`, which AGENTS.md
// otherwise rules out: TypeScript 7 has no JS API, and no parser in our
// devDependencies reads TypeScript syntax. When the `typescript` alias goes,
// this module needs another parser; nothing else does.

import ts from "typescript";

type Declaration =
  | ts.InterfaceDeclaration
  | ts.TypeAliasDeclaration
  | ts.EnumDeclaration;

const isDeclaration = (node: ts.Node): node is Declaration =>
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) ||
  ts.isEnumDeclaration(node);

const parse = (fileName: string, source: string): ts.SourceFile =>
  ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);

/** The names of the types `node` refers to (`A.B` counts as `A`). */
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

export interface ExtractOptions {
  /** The upstream file's name, for errors. */
  readonly fileName: string;
  /** The upstream root type. */
  readonly root: string;
  /** The root's name in the generated file. */
  readonly rootName: string;
  /** A doc comment for the root, in place of upstream's. */
  readonly rootDoc?: string;
}

/** `root` and every declaration it reaches, by reference. */
const reachable = (
  file: ts.SourceFile,
  { fileName, root }: Pick<ExtractOptions, "fileName" | "root">,
): Set<Declaration> => {
  const declared = new Map<string, Declaration>();
  for (const statement of file.statements) {
    if (isDeclaration(statement)) declared.set(statement.name.text, statement);
  }
  if (!declared.has(root)) {
    throw new Error(`${fileName} declares no type named ${root}`);
  }
  const reached = new Set<Declaration>();
  const reach = (name: string): void => {
    const declaration = declared.get(name);
    if (declaration === undefined) {
      if (BUILTINS.has(name)) return;
      throw new Error(`${name} is referenced but not declared in ${fileName}`);
    }
    if (reached.has(declaration)) return;
    reached.add(declaration);
    const own = new Set(
      ts.isEnumDeclaration(declaration)
        ? []
        : declaration.typeParameters?.map((p) => p.name.text),
    );
    for (const ref of referencedNames(declaration)) {
      if (!own.has(ref)) reach(ref);
    }
  };
  reach(root);
  return reached;
};

/** One declaration as exported source text, under its doc comments. */
const render = (
  file: ts.SourceFile,
  declaration: Declaration,
  { root, rootName, rootDoc }: ExtractOptions,
): string => {
  const source = file.text;
  const isRoot = declaration.name.text === root;
  const docs =
    isRoot && rootDoc !== undefined
      ? [`/** ${rootDoc} */`]
      : ts
          .getJSDocCommentsAndTags(declaration)
          .filter((doc) => ts.isJSDoc(doc))
          .map((doc) => doc.getText(file));
  const text = isRoot
    ? `${source.slice(declaration.getStart(file), declaration.name.getStart(file))}${rootName}${source.slice(declaration.name.end, declaration.end)}`
    : declaration.getText(file);
  const exported = text.replace(/^(?:export\s+)?(?:declare\s+)?/u, "export ");
  return [...docs, exported].join("\n");
};

/**
 * The root type and every declaration it reaches, in source order, as
 * exported source text (no `declare`) with upstream's doc comments. The root
 * is renamed, and gets `rootDoc` when given. Throws when the root, or
 * anything it references, isn't declared in the file.
 */
export const extractDeclarations = (
  source: string,
  options: ExtractOptions,
): string => {
  const file = parse(options.fileName, source);
  const rendered = [...reachable(file, options)]
    .toSorted((a, b) => a.pos - b.pos)
    .map((declaration) => render(file, declaration, options));
  return `${rendered.join("\n\n")}\n`;
};

const memberNames = (
  members: ts.NodeArray<ts.TypeElement>,
  file: ts.SourceFile,
): string[] =>
  members.flatMap((member) => {
    if (!ts.isPropertySignature(member)) {
      return [];
    }
    const { name } = member;
    return [
      ts.isIdentifier(name) || ts.isStringLiteral(name)
        ? name.text
        : name.getText(file),
    ];
  });

/**
 * The property names of a generated file's root type: the one interface or
 * object type alias no other declaration in the file refers to. Index
 * signatures are not keys. Undefined when there isn't exactly one such root,
 * or it isn't an object type, so a source needs no code of its own for this.
 */
export const topLevelKeys = (code: string): readonly string[] | undefined => {
  const file = parse("generated.ts", code);
  const declarations = file.statements.filter(
    (s): s is ts.InterfaceDeclaration | ts.TypeAliasDeclaration =>
      ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s),
  );
  const roots = declarations.filter(
    (candidate) =>
      !declarations.some(
        (other) =>
          other !== candidate &&
          referencedNames(other).has(candidate.name.text),
      ),
  );
  const [root] = roots;
  if (roots.length !== 1 || root === undefined) {
    return undefined;
  }
  if (ts.isInterfaceDeclaration(root)) {
    return memberNames(root.members, file);
  }
  return ts.isTypeLiteralNode(root.type)
    ? memberNames(root.type.members, file)
    : undefined;
};
