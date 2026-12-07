import { describe, expect, it } from "vitest";
import { claudeCodeSource } from "./agent-config-claude-code.ts";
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
  name: "@anthropic-ai/claude-agent-sdk",
  version,
  dist: { integrity, tarball: "ignored" },
});

describe("claudeCodeSource.latest", () => {
  it("pins the version npm's latest dist-tag points at, with the registry's integrity", async () => {
    const net = fakeNet(latest("0.3.340"));
    const entry = await claudeCodeSource.latest(net);
    expect(entry).toStrictEqual({ version: "0.3.340", integrity: SRI });
    expect(net.urls).toStrictEqual([
      "https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/latest",
    ]);
    expect(claudeCodeSource.resolve(entry).version).toBe("0.3.340");
  });

  it("fails when latest isn't a plain X.Y.Z release", async () => {
    await expect(
      claudeCodeSource.latest(fakeNet(latest("0.3.340-beta.1"))),
    ).rejects.toThrow(/Invalid string/u);
  });

  it("fails when the registry gives no SRI integrity", async () => {
    await expect(
      claudeCodeSource.latest(fakeNet(latest("0.3.340", "deadbeef"))),
    ).rejects.toThrow(/Invalid string/u);
  });
});
