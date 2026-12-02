import { describe, expect, it } from "vitest";
import {
  driftedPaths,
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
