import { describe, expect, it } from "vitest";
import {
  driftedPaths,
  generatedFile,
  sameGeneratedCode,
  verifyIntegrity,
  withVersionsTable,
} from "./agent-config-core.ts";

const bytes = new TextEncoder().encode("hello");
// `printf hello | openssl dgst -sha256 -binary | base64`
const HELLO_SHA256 = "sha256-LPJNul+wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ=";

describe("verifyIntegrity", () => {
  it("accepts the bytes the manifest pins", () => {
    expect(() => {
      verifyIntegrity(bytes, HELLO_SHA256, "hello");
    }).not.toThrow();
  });

  it("rejects any other bytes, naming both hashes", () => {
    expect(() => {
      verifyIntegrity(new TextEncoder().encode("hellp"), HELLO_SHA256, "x");
    }).toThrow(/x failed its integrity check: the manifest pins sha256-LPJ/u);
  });
});

describe("withVersionsTable", () => {
  it("replaces only what is between the markers", () => {
    const doc =
      "intro\n<!-- agent-config:start -->\nold\n<!-- agent-config:end -->\nouter\n";
    const out = withVersionsTable(doc, "| new |");
    expect(out).toMatch(/^intro\n<!-- agent-config:start -->\n/u);
    expect(out).toContain("\n\n| new |\n\n<!-- agent-config:end -->\nouter\n");
    expect(out).not.toContain("old");
  });

  it("fails on a page without the markers", () => {
    expect(() => withVersionsTable("no markers", "| t |")).toThrow(/block/u);
  });
});

describe("driftedPaths", () => {
  it("names the files that differ or are missing", () => {
    const generated = new Map([
      ["a.ts", "A"],
      ["b.ts", "B"],
      ["c.ts", "C"],
    ]);
    const checkedIn = new Map([
      ["a.ts", "A"],
      ["b.ts", "B, edited by hand"],
      ["c.ts", undefined],
    ]);
    expect(driftedPaths(generated, checkedIn)).toStrictEqual(["b.ts", "c.ts"]);
  });
});

describe("sameGeneratedCode", () => {
  const file = (version: string, cli: string, code: string): string =>
    generatedFile(
      { agent: "Codex" },
      {
        version,
        artifactUrl: `https://example.com/${version}.tgz`,
        integrity: `sha512-${version}`,
        releaseUrl: `https://example.com/${version}`,
      },
      { code, cliVersion: cli },
    );

  it("ignores the header: a pin bump with the same type is no change", () => {
    expect(
      sameGeneratedCode(
        file("1.0.0", "1.0.0", "export type A = { a?: string };\n"),
        file("1.1.0", "1.1.0", "export type A = { a?: string };\n"),
      ),
    ).toBe(true);
  });

  it("sees a change to the type itself", () => {
    expect(
      sameGeneratedCode(
        file("1.0.0", "1.0.0", "export type A = { a?: string };\n"),
        file("1.1.0", "1.1.0", "export type A = { a?: string; b?: 1 };\n"),
      ),
    ).toBe(false);
  });

  it("treats a missing old file as a change", () => {
    expect(
      sameGeneratedCode(undefined, file("1.1.0", "1.1.0", "type A = 1;\n")),
    ).toBe(false);
  });
});
