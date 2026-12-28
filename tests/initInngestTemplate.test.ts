import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { runCli } from "./helpers/runCli.js";

// The inngest template as a user gets it: `sandcastle init --template inngest`
// scaffolds the app into a new directory, then its node_modules gets this
// package (a link to the built dist) and the app's own dependencies (links
// into this repo's node_modules), as an install would leave them. The app is
// then typechecked, and its own tests run: the run function on Inngest's test
// engine and the fake sandbox (success, a time-limit report, a missing
// webhook), and the webhook route rejecting a bad signature.

const ROOT = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const TSC = path.join(
  path.dirname(require.resolve("@typescript/native/package.json")),
  "bin",
  "tsc",
);
const VITEST = path.join(
  path.dirname(require.resolve("vitest/package.json")),
  "vitest.mjs",
);

const PackageJson = z.object({
  version: z.string().optional(),
  dependencies: z.record(z.string(), z.string()),
  devDependencies: z.record(z.string(), z.string()),
});

const readPackageJson = (dir: string) =>
  PackageJson.parse(
    JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")),
  );

/** Every file under `dir`, relative to it, with forward slashes. */
const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(dir, path.join(entry.parentPath, entry.name))
        .replaceAll("\\", "/"),
    );

/** Links the app's dependencies into its node_modules, as an install would. */
const install = (app: string): void => {
  const { dependencies, devDependencies } = readPackageJson(app);
  const names = [
    ...Object.keys({ ...dependencies, ...devDependencies }),
    "@types",
  ].filter(
    (name) => name !== "@ai-hero/sandcastle" && !name.startsWith("@types/"),
  );
  const link = (target: string, name: string): void => {
    const at = path.join(app, "node_modules", name);
    mkdirSync(path.dirname(at), { recursive: true });
    symlinkSync(target, at, "junction");
  };
  link(ROOT, "@ai-hero/sandcastle");
  for (const name of names) {
    const target = path.join(ROOT, "node_modules", name);
    // tsx and the `typescript` CLI: the test runs this repo's own.
    if (existsSync(target)) {
      link(target, name);
    }
  }
};

/** This process's env, minus the parent vitest's own variables. */
const childEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST")),
  );

describe("sandcastle init --template inngest", () => {
  let parent = "";

  beforeAll(() => {
    parent = mkdtempSync(path.join(tmpdir(), "init-inngest-"));
  });

  afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
  });

  const scaffold = async (name: string, ...flags: string[]) => {
    const cwd = path.join(parent, name);
    mkdirSync(cwd);
    const result = await runCli(["init", "--template", "inngest", ...flags], {
      cwd,
    });
    return { cwd, app: path.join(cwd, "sandcastle-inngest"), result };
  };

  it("scaffolds the app into sandcastle-inngest/, pinned to this version of Sandcastle", async () => {
    const { app, result } = await scaffold("files");

    expect({ exitCode: result.exitCode, stderr: result.stderr }).toMatchObject({
      exitCode: 0,
    });
    expect(new Set(filesUnder(app))).toStrictEqual(
      new Set([
        ".env.example",
        ".gitignore",
        "README.md",
        "package.json",
        "src/client.ts",
        "src/dev.ts",
        "src/events.ts",
        "src/index.ts",
        "src/run.ts",
        "src/secret.ts",
        "src/setup.ts",
        "src/webhook.ts",
        "test/app.ts",
        "test/engine.ts",
        "test/run.test.ts",
        "test/webhook.test.ts",
        "test/world.ts",
        "tsconfig.json",
        "vercel.json",
      ]),
    );
    const { dependencies } = readPackageJson(app);
    expect(dependencies["@ai-hero/sandcastle"]).toBe(
      readPackageJson(ROOT).version,
    );
    expect(Object.keys(dependencies)).toStrictEqual(
      expect.arrayContaining(["@daytona/sdk", "hono", "inngest"]),
    );
    expect(result.stdout).toContain("cd sandcastle-inngest");
  }, 60_000);

  it("fails when sandcastle-inngest/ already exists, writing nothing", async () => {
    const cwd = path.join(parent, "exists");
    mkdirSync(path.join(cwd, "sandcastle-inngest"), { recursive: true });

    const result = await runCli(["init", "--template", "inngest"], { cwd });

    expect(result.exitCode).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain("already exists");
    expect(readdirSync(path.join(cwd, "sandcastle-inngest"))).toStrictEqual([]);
  }, 60_000);

  it("takes no --agent or --sandbox, and writes nothing when given them", async () => {
    const { app, result } = await scaffold(
      "flags",
      "--agent",
      "claude-code",
      "--sandbox",
      "docker",
    );

    expect(result.exitCode).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain(
      "The inngest template takes no --agent, --sandbox",
    );
    expect(existsSync(app)).toBe(false);
  }, 60_000);

  // The package's types are in dist/, and the fake sandbox runs real `sh`:
  // POSIX only, as for the blank template.
  describe.skipIf(process.platform === "win32")("the scaffolded app", () => {
    let app = "";

    beforeAll(async () => {
      const made = await scaffold("app");
      if (made.result.exitCode !== 0) {
        throw new Error(`init failed: ${made.result.stderr}`);
      }
      ({ app } = made);
      install(app);
    }, 60_000);

    it("typechecks against the package", () => {
      const tsc = spawnSync(process.execPath, [TSC, "-p", app], {
        encoding: "utf8",
      });

      expect({ status: tsc.status, stdout: tsc.stdout }).toStrictEqual({
        status: 0,
        stdout: "",
      });
    }, 120_000);

    it("passes its own tests: success, time-limit, missing webhook and a bad signature", () => {
      const vitest = spawnSync(
        process.execPath,
        [VITEST, "run", "--reporter=verbose"],
        { cwd: app, encoding: "utf8", env: childEnv() },
      );

      expect({ status: vitest.status, output: vitest.stdout }).toMatchObject({
        status: 0,
      });
      for (const name of [
        "succeeds: the report reaches the route",
        "returns a time-limit report",
        "with no webhook, the wait times out",
        "rejects a report with a bad signature with 401",
      ]) {
        expect(vitest.stdout).toContain(name);
      }
    }, 120_000);
  });
});
