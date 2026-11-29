// Runs `npm run build` when dist/ is missing or older than its inputs, and
// does nothing otherwise. Run as a script for `prelint`, `prelint:report` and
// `preapi:report`: lint's type-aware rules read the package's types (the
// scripts in .sandcastle/ import @ai-hero/sandcastle, typed from dist), and
// the API report reads dist/*.d.ts.
//
// Its default export is a vitest globalSetup (vitest.config.ts,
// vitest.local.config.ts): the CLI tests spawn the built bin, dist/main.js,
// so every vitest run, however it is started (`npm test`, `npx vitest run
// <file>`, watch mode), checks dist/ first, and watch mode checks it again
// before each rerun. A fresh checkout, or a stale dist/ after an edit or a
// branch switch, gets built once; repeat runs skip straight to the tests.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TestProject } from "vitest/node";

const ROOT = path.resolve(import.meta.dirname, "..");

/** What the build reads: a change to any of these makes dist/ stale. */
const INPUTS = [
  "src",
  "package.json",
  "package-lock.json",
  "tsup.config.ts",
  "tsup.supervisor.config.ts",
  "tsconfig.json",
  "scripts/copy-templates.mjs",
  "scripts/check-public-types-effect-free.mjs",
];

/** What the build writes that the tests and lint need. */
const OUTPUTS = [
  "dist/main.js",
  "dist/index.js",
  "dist/index.d.ts",
  "dist/supervisor.js",
  "dist/keeper.js",
];

/** Newest mtime under `p` (a file or a directory), or 0 if absent. */
const newestMtime = async (p: string): Promise<number> => {
  const s = await stat(p).catch(() => undefined);
  if (s === undefined) {
    return 0;
  }
  if (!s.isDirectory()) {
    return s.mtimeMs;
  }
  const entries = await readdir(p);
  const children = await Promise.all(
    entries.map(async (entry) => newestMtime(path.join(p, entry))),
  );
  return Math.max(s.mtimeMs, ...children);
};

/** Oldest mtime among `files`, or 0 if any is missing. */
const oldestMtime = async (files: readonly string[]): Promise<number> => {
  const stats = await Promise.all(
    files.map(async (file) => stat(file).catch(() => undefined)),
  );
  if (stats.some((s) => s === undefined)) {
    return 0;
  }
  return Math.min(...stats.map((s) => s?.mtimeMs ?? 0));
};

const build = async (): Promise<void> => {
  const child = spawn("npm", ["run", "build"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  await once(child, "close");
  if (child.exitCode !== 0) {
    throw new Error(`npm run build exited with ${String(child.exitCode)}`);
  }
};

/** Builds dist/ if it is missing or older than any of its inputs. */
export const ensureBuild = async (): Promise<void> => {
  const [inputs, outputs] = await Promise.all([
    Promise.all(INPUTS.map(async (p) => newestMtime(path.join(ROOT, p)))).then(
      (ms) => Math.max(...ms),
    ),
    oldestMtime(OUTPUTS.map((p) => path.join(ROOT, p))),
  ]);
  if (outputs === 0) {
    console.log("dist/ is missing: building first.");
    await build();
  } else if (outputs < inputs) {
    console.log("dist/ is older than its sources: rebuilding first.");
    await build();
  }
};

/** vitest globalSetup: build before the run, and before each watch rerun. */
export default async function setup(project: TestProject): Promise<void> {
  project.onTestsRerun(ensureBuild);
  await ensureBuild();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await ensureBuild();
}
