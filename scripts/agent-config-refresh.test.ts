import { describe, expect, it } from "vitest";
import {
  keyDiff,
  refreshChangeset,
  refreshPrBody,
  topLevelKeys,
} from "./agent-config-refresh.ts";
import type { PinChange } from "./agent-config-refresh.ts";

describe("topLevelKeys", () => {
  it("lists the properties of the one declaration nothing else references", () => {
    const code = `
      export type Mode = "a" | "b";
      export interface Root {
        mode?: Mode;
        "quoted-key"?: Inner;
        [k: string]: unknown;
      }
      export interface Inner { deep?: string }
    `;
    expect(topLevelKeys(code)).toStrictEqual(["mode", "quoted-key"]);
  });

  it("reads a root written as an object type alias", () => {
    expect(
      topLevelKeys(
        "export type Config = { a?: Sub; b: string };\ntype Sub = {};",
      ),
    ).toStrictEqual(["a", "b"]);
  });

  it("gives up when no single root is found", () => {
    expect(
      topLevelKeys("interface A { a: 1 }\ninterface B { b: 1 }"),
    ).toBeUndefined();
  });
});

describe("keyDiff", () => {
  it("names the keys added and removed, sorted", () => {
    expect(keyDiff(["b", "a", "gone"], ["c", "a", "b", "aa"])).toStrictEqual({
      added: ["aa", "c"],
      removed: ["gone"],
    });
  });

  it("is unknown when either side could not be read", () => {
    expect(keyDiff(undefined, ["a"])).toBeUndefined();
  });
});

const codex = { agent: "Codex", publicType: "CodexConfig" };
const pin = (version: string) => ({
  version,
  releaseUrl: `https://example.test/${version}`,
});
const change: PinChange = {
  source: codex,
  from: pin("rust-v0.170.0"),
  to: pin("rust-v0.173.0"),
  cliVersion: "0.173.0",
  keys: { added: ["new_key", "other"], removed: ["old_key"] },
};
const versions = [
  { agent: "Codex", cliVersion: "0.173.0" },
  { agent: "OpenCode", cliVersion: "1.19.6" },
];

describe("refreshChangeset", () => {
  it("is a minor changeset naming every agent's CLI version and the key changes", () => {
    const changeset = refreshChangeset([change], versions);
    expect(changeset).toMatch(/^---\n"@ai-hero\/sandcastle": minor\n---\n\n/u);
    expect(changeset).toContain(
      "Refresh the generated agent config types to Codex 0.173.0 and OpenCode 1.19.6.",
    );
    expect(changeset).toContain(
      "`CodexConfig` gains `new_key` and `other`, and loses `old_key`.",
    );
  });
});

describe("refreshPrBody", () => {
  it("lists each version change with links and the key summary", () => {
    const body = refreshPrBody([change]);
    expect(body).toContain(
      "| Codex | [rust-v0.170.0](https://example.test/rust-v0.170.0) | [rust-v0.173.0](https://example.test/rust-v0.173.0) | 0.173.0 |",
    );
    expect(body).toContain("**Added:** `new_key`, `other`");
    expect(body).toContain("**Removed:** `old_key`");
  });

  it("says so when a source's keys could not be read", () => {
    expect(refreshPrBody([{ ...change, keys: undefined }])).toContain(
      "couldn't list",
    );
  });

  it("says so when the top-level keys did not change", () => {
    expect(
      refreshPrBody([{ ...change, keys: { added: [], removed: [] } }]),
    ).toContain("No top-level keys added or removed.");
  });
});
