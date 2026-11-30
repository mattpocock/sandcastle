// The examples check: every TypeScript block in the user docs type-checks
// against the source. See CLAUDE.md, "User docs".
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

export interface DocsPage {
  /** Repo-relative, as reported: `docs/guide/run.md`. */
  readonly file: string;
  readonly markdown: string;
}

export interface BlockFailure {
  readonly file: string;
  /** 1-based, counting every fenced block on the page. */
  readonly block: number;
  /** The line of the opening fence. */
  readonly line: number;
  readonly reasons: readonly string[];
}

interface Block {
  readonly file: string;
  readonly block: number;
  readonly line: number;
  readonly lang: string;
  readonly code: string;
}

const FENCE = /^```(?<lang>[^\s`]*)/u;

/** Every top-level fenced block on a page. */
const blocksOf = (page: DocsPage): Block[] => {
  const lines = page.markdown.split("\n");
  const blocks: Block[] = [];
  let open: { line: number; lang: string; body: string[] } | undefined;
  for (const [index, text] of lines.entries()) {
    const fence = FENCE.exec(text);
    if (open === undefined) {
      if (fence !== null) {
        open = { line: index + 1, lang: fence.groups?.lang ?? "", body: [] };
      }
    } else if (text.startsWith("```")) {
      blocks.push({
        file: page.file,
        block: blocks.length + 1,
        line: open.line,
        lang: open.lang,
        code: open.body.join("\n"),
      });
      open = undefined;
    } else {
      open.body.push(text);
    }
  }
  return blocks;
};

const isTypeScript = (block: Block) =>
  block.lang === "ts" || block.lang === "typescript";

/** A fold's markers: whole-line comments, an optional label after `#region`. */
const FOLD_START = /^\s*\/\/ #region(?:\s|$)/u;
const FOLD_END = /^\s*\/\/ #endregion\s*$/u;
/** `// ...` or `/* ... *\/`: lines cut from the example instead of folded. */
const GAP = /\/\/\s*\.\.\.|\/\*\s*\.\.\./u;

/** What is wrong with a block before it is compiled: its marks, gaps, folds. */
const markupProblems = (block: Block): string[] => {
  if (block.lang === "") {
    return ["no language: mark it `ts`, or a non-code language such as `text`"];
  }
  if (!isTypeScript(block)) return [];
  const problems: string[] = [];
  let openFold: number | undefined;
  for (const [index, text] of block.code.split("\n").entries()) {
    const line = block.line + index + 1;
    if (FOLD_START.test(text)) {
      if (openFold !== undefined) {
        problems.push(`line ${line}: \`// #region\` inside another fold`);
      }
      openFold = line;
    } else if (FOLD_END.test(text)) {
      if (openFold === undefined) {
        problems.push(
          `line ${line}: \`// #endregion\` with no \`// #region\` before it`,
        );
      }
      openFold = undefined;
    } else if (GAP.test(text)) {
      problems.push(
        `line ${line}: a \`// ...\` gap: fold the hidden lines instead`,
      );
    }
  }
  if (openFold !== undefined) {
    problems.push(
      `line ${openFold}: \`// #region\` with no \`// #endregion\` after it`,
    );
  }
  return problems;
};

const TSCONFIG = {
  extends: path.join(root, "tsconfig.json"),
  compilerOptions: {
    lib: ["ESNext"],
    module: "ESNext",
    moduleResolution: "Bundler",
    moduleDetection: "force",
    rootDir: root,
    noEmit: true,
    declaration: false,
    declarationMap: false,
    plugins: [],
    paths: {
      "@ai-hero/sandcastle": [path.join(root, "src/index.ts")],
      "@ai-hero/sandcastle/sandboxes/*": [
        path.join(root, "src/sandboxes/*.ts"),
      ],
    },
  },
};

const DIAGNOSTIC =
  /^b(?<id>\d+)\.ts\((?<line>\d+),\d+\): error (?<code>TS\d+): (?<message>.*)$/u;

/** The compiler's output, errors included: tsc exits non-zero on any. */
const runTsc = (dir: string): string => {
  const result = spawnSync(
    path.join(root, "node_modules", ".bin", "tsc"),
    ["-p", "tsconfig.json", "--pretty", "false"],
    { cwd: dir, encoding: "utf8" },
  );
  if (result.error !== undefined) throw result.error;
  return result.stdout + result.stderr;
};

/** tsc's diagnostics, as each failing block's errors in lines of the page. */
const diagnosticsByBlock = (
  output: string,
  blocks: readonly Block[],
): Map<Block, string[]> => {
  const errors = new Map<Block, string[]>();
  for (const text of output.split("\n")) {
    if (text === "" || text.startsWith(" ")) continue;
    const match = DIAGNOSTIC.exec(text);
    const block = blocks[Number(match?.groups?.id)];
    if (match?.groups === undefined || block === undefined) {
      throw new Error(`docs examples: unexpected tsc output: ${text}`);
    }
    const { line, code, message } = match.groups;
    errors.set(block, [
      ...(errors.get(block) ?? []),
      `line ${block.line + Number(line)}: ${code} ${message}`,
    ]);
  }
  return errors;
};

/**
 * One run of the repo's compiler over the blocks (TypeScript 7 has no JS API,
 * so it runs as a process), one module per block.
 */
const compileOnce = async (
  blocks: readonly Block[],
): Promise<Map<Block, string[]>> => {
  const cache = path.join(root, "node_modules", ".cache");
  await mkdir(cache, { recursive: true });
  const dir = await mkdtemp(path.join(cache, "docs-examples-"));
  try {
    const files = blocks.map((_, id) => `b${id}.ts`);
    await writeFile(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({
        ...TSCONFIG,
        // The root config excludes node_modules, where this directory is.
        exclude: [],
        files: [...files, path.join(root, "src/vercel-sandbox.d.ts")],
      }),
    );
    await Promise.all(
      blocks.map(async (block, id) => {
        await writeFile(path.join(dir, files[id] ?? ""), block.code);
      }),
    );
    return diagnosticsByBlock(runTsc(dir), blocks);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

/**
 * Each block's errors. A syntax error anywhere stops tsc before it checks
 * types, so the failing blocks are dropped and the rest compiled again, until
 * a run finds nothing new.
 */
const typeCheck = async (
  blocks: readonly Block[],
  errors = new Map<Block, string[]>(),
): Promise<Map<Block, string[]>> => {
  const found = blocks.length === 0 ? errors : await compileOnce(blocks);
  if (found.size === 0 || found === errors) return errors;
  for (const [block, list] of found) errors.set(block, list);
  return typeCheck(
    blocks.filter((block) => !found.has(block)),
    errors,
  );
};

/** Every failing block on the pages, in page order. */
export const checkExamples = async (
  pages: readonly DocsPage[],
): Promise<readonly BlockFailure[]> => {
  const blocks = pages.flatMap((page) => blocksOf(page));
  const errors = await typeCheck(blocks.filter((block) => isTypeScript(block)));
  return blocks.flatMap((block) => {
    const reasons = [...markupProblems(block), ...(errors.get(block) ?? [])];
    return reasons.length === 0
      ? []
      : [{ file: block.file, block: block.block, line: block.line, reasons }];
  });
};

/** Failing blocks allowed per page: `{ "docs/guide/run.md": 3 }`. */
export type Allowlist = Readonly<Record<string, number>>;

const blocksWord = (count: number) =>
  `${count} failing TypeScript block${count === 1 ? "" : "s"}`;

/**
 * Every page whose failing-block count differs from its allowlist count. A
 * rise lists the page's failing blocks; a fall asks for the lower count, so
 * the allowlist only shrinks.
 */
export const compareWithAllowlist = (
  failures: readonly BlockFailure[],
  allowlist: Allowlist,
): string[] => {
  const files = [
    ...new Set([...failures.map((f) => f.file), ...Object.keys(allowlist)]),
  ].toSorted();
  return files.flatMap((file) => {
    const onPage = failures.filter((failure) => failure.file === file);
    const allowed = allowlist[file] ?? 0;
    const head = `${file}: ${blocksWord(onPage.length)}, ${allowed} allowed:`;
    if (onPage.length > allowed) {
      return [
        [
          head,
          ...onPage.flatMap(({ block, line, reasons }) =>
            reasons.map(
              (reason) => `  block ${block} (line ${line}): ${reason}`,
            ),
          ),
        ].join("\n"),
      ];
    }
    return onPage.length < allowed
      ? [`${head} lower its allowlist count to ${onPage.length}`]
      : [];
  });
};
