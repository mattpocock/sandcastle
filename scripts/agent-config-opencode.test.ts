import { describe, expect, it } from "vitest";
import { opencodeSource } from "./agent-config-opencode.ts";
import type { Net } from "./agent-config-source.ts";

const SRI = "sha512-AAAA";

const fakeNet = (manifest: unknown): Net & { urls: string[] } => {
  const urls: string[] = [];
  return {
    urls,
    json: async (url) => {
      urls.push(url);
      return manifest;
    },
    bytes: async (url) => {
      urls.push(url);
      throw new Error("latest only reads the registry's JSON");
    },
  };
};

const latest = (version: string, integrity: string = SRI) => ({
  name: "@opencode-ai/sdk",
  version,
  dist: { integrity, tarball: "ignored" },
});

describe("opencodeSource.latest", () => {
  it("pins the version npm's latest dist-tag points at, with the registry's integrity", async () => {
    const net = fakeNet(latest("1.20.0"));
    const entry = await opencodeSource.latest(net);
    expect(entry).toStrictEqual({ version: "1.20.0", integrity: SRI });
    expect(net.urls).toStrictEqual([
      "https://registry.npmjs.org/@opencode-ai/sdk/latest",
    ]);
    expect(opencodeSource.resolve(entry).version).toBe("1.20.0");
  });

  it("fails when latest isn't a plain X.Y.Z release", async () => {
    await expect(
      opencodeSource.latest(fakeNet(latest("1.20.0-beta.1"))),
    ).rejects.toThrow(/Invalid string/u);
  });

  it("fails when the registry gives no SRI integrity", async () => {
    await expect(
      opencodeSource.latest(fakeNet(latest("1.20.0", "deadbeef"))),
    ).rejects.toThrow(/Invalid string/u);
  });
});
