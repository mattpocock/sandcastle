import { Effect, Option } from "effect";
import { describe, expect, it } from "vitest";
import type { DeveloperDirSources } from "./seatbeltDeveloperDir.js";
import {
  XCODE_SELECT_LINK,
  developerDirReadRoot,
  resolveDeveloperDir,
} from "./seatbeltDeveloperDir.js";

/** Sources over a fake filesystem of real paths, recording what was asked. */
const sources = (opts: {
  envDeveloperDir?: string;
  realPaths: Record<string, string>;
  xcodeSelect?: string;
}): DeveloperDirSources & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    envDeveloperDir: opts.envDeveloperDir,
    realPath: (path) => {
      calls.push(`realPath ${path}`);
      const real = opts.realPaths[path];
      return real === undefined
        ? Effect.fail(new Error(`ENOENT ${path}`))
        : Effect.succeed(real);
    },
    xcodeSelectPrint: Effect.suspend(() => {
      calls.push("xcode-select -p");
      return opts.xcodeSelect === undefined
        ? Effect.fail(new Error("xcode-select: error"))
        : Effect.succeed(opts.xcodeSelect);
    }),
  };
};

const resolve = (s: DeveloperDirSources): Option.Option<string> =>
  Effect.runSync(resolveDeveloperDir(s));

const XCODE = "/Applications/Xcode.app/Contents/Developer";
const CLT = "/Library/Developer/CommandLineTools";

describe("resolveDeveloperDir", () => {
  it("uses the sandbox's DEVELOPER_DIR first, realpathed, and asks nothing else", () => {
    const s = sources({
      envDeveloperDir: "/opt/clt",
      realPaths: { "/opt/clt": CLT, [XCODE_SELECT_LINK]: XCODE },
      xcodeSelect: XCODE,
    });
    expect(resolve(s)).toEqual(Option.some(CLT));
    expect(s.calls).toEqual(["realPath /opt/clt"]);
  });

  it("gives none for a DEVELOPER_DIR that doesn't exist, rather than another dir xcrun won't use", () => {
    const s = sources({
      envDeveloperDir: "/nope",
      realPaths: { [XCODE_SELECT_LINK]: XCODE },
      xcodeSelect: XCODE,
    });
    expect(resolve(s)).toEqual(Option.none());
  });

  it("uses the xcode-select link when DEVELOPER_DIR isn't set, without running xcode-select", () => {
    const s = sources({
      realPaths: { [XCODE_SELECT_LINK]: XCODE },
      xcodeSelect: CLT,
    });
    expect(resolve(s)).toEqual(Option.some(XCODE));
    expect(s.calls).toEqual([`realPath ${XCODE_SELECT_LINK}`]);
  });

  it("ignores an empty DEVELOPER_DIR, as xcrun does", () => {
    const s = sources({
      envDeveloperDir: "",
      realPaths: { [XCODE_SELECT_LINK]: XCODE },
    });
    expect(resolve(s)).toEqual(Option.some(XCODE));
  });

  it("falls back to xcode-select -p, realpathed, when the link is missing (#1689)", () => {
    const s = sources({
      realPaths: { "/Applications/Xcode_26.6.app/Contents/Developer": XCODE },
      xcodeSelect: "/Applications/Xcode_26.6.app/Contents/Developer",
    });
    expect(resolve(s)).toEqual(Option.some(XCODE));
    expect(s.calls).toEqual([
      `realPath ${XCODE_SELECT_LINK}`,
      "xcode-select -p",
      "realPath /Applications/Xcode_26.6.app/Contents/Developer",
    ]);
  });

  it("gives none when there's no link and xcode-select fails (no developer tools)", () => {
    expect(resolve(sources({ realPaths: {} }))).toEqual(Option.none());
  });
});

describe("developerDirReadRoot", () => {
  it("is the dir itself for the Command Line Tools", () => {
    expect(developerDirReadRoot(CLT)).toBe(CLT);
  });

  it("is the bundle's Contents, not the whole bundle, for an Xcode.app", () => {
    expect(
      developerDirReadRoot("/Applications/Xcode_26.6.app/Contents/Developer"),
    ).toBe("/Applications/Xcode_26.6.app/Contents");
  });
});
