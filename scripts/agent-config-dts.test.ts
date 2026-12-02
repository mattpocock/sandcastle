import { describe, expect, it } from "vitest";
import { extractDeclarations, topLevelKeys } from "./agent-config-dts.ts";

const UPSTREAM = `import { z } from "zod";
/** Log level. */
export type Level = "a" | "b";
export declare interface Unused { x?: string }
/** Upstream's root doc: edit src/elsewhere.ts. */
export declare interface Config {
  /** The level. */
  level?: Level;
  agents?: Record<string, Agent<string>>;
  mode?: Mode;
}
export type Agent<T> = { name?: T; tags?: Array<Level> };
export declare enum Mode { A = "a" }
`;

const extract = (source: string, rootDoc?: string): string =>
  extractDeclarations(source, {
    fileName: "types.d.ts",
    root: "Config",
    rootName: "MyConfig",
    rootDoc,
  });

describe("extractDeclarations", () => {
  it("copies the root and what it reaches, in source order, exported", () => {
    expect(extract(UPSTREAM)).toBe(`/** Log level. */
export type Level = "a" | "b";

/** Upstream's root doc: edit src/elsewhere.ts. */
export interface MyConfig {
  /** The level. */
  level?: Level;
  agents?: Record<string, Agent<string>>;
  mode?: Mode;
}

export type Agent<T> = { name?: T; tags?: Array<Level> };

export enum Mode { A = "a" }
`);
  });

  it("puts our own doc on the root when given one", () => {
    expect(extract(UPSTREAM, "Ours.")).toContain(
      "/** Ours. */\nexport interface MyConfig {",
    );
  });

  it("throws on a reference the file doesn't declare", () => {
    expect(() => extract("export type Config = { a?: Missing };")).toThrow(
      /Missing is referenced but not declared in types\.d\.ts/u,
    );
  });

  it("throws when the file has no root", () => {
    expect(() => extract("export type Other = {};")).toThrow(
      /types\.d\.ts declares no type named Config/u,
    );
  });
});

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
