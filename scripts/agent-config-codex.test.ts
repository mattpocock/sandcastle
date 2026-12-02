import { describe, expect, it } from "vitest";
import { codexSource } from "./agent-config-codex.ts";
import type { Net } from "./agent-config-source.ts";

const schema = new TextEncoder().encode("hello");
// `printf hello | sha256sum`, and the same digest as SRI.
const HEX = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
const SRI = "sha256-LPJNul+wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ=";

const fakeNet = (release: unknown): Net & { urls: string[] } => {
  const urls: string[] = [];
  return {
    urls,
    json: async (url) => {
      urls.push(url);
      return release;
    },
    bytes: async (url) => {
      urls.push(url);
      return schema;
    },
  };
};

const release = (tag: string, digest: string | null = `sha256:${HEX}`) => ({
  tag_name: tag,
  assets: [
    { name: "codex-x86_64.tar.gz", digest: null },
    { name: "config-schema.json", digest },
  ],
});

describe("codexSource.latest", () => {
  it("pins openai/codex's latest release with the hash of its config-schema.json", async () => {
    const net = fakeNet(release("rust-v0.180.0"));
    const entry = await codexSource.latest(net);
    expect(entry).toStrictEqual({ tag: "rust-v0.180.0", integrity: SRI });
    expect(net.urls).toStrictEqual([
      "https://api.github.com/repos/openai/codex/releases/latest",
      "https://github.com/openai/codex/releases/download/rust-v0.180.0/config-schema.json",
    ]);
    expect(codexSource.resolve(entry).version).toBe("rust-v0.180.0");
  });

  it("accepts an asset GitHub has no digest for", async () => {
    await expect(
      codexSource.latest(fakeNet(release("rust-v0.180.0", null))),
    ).resolves.toStrictEqual({ tag: "rust-v0.180.0", integrity: SRI });
  });

  it("fails when the download doesn't match GitHub's digest", async () => {
    await expect(
      codexSource.latest(fakeNet(release("rust-v0.180.0", "sha256:00"))),
    ).rejects.toThrow(/digest/u);
  });

  it("fails when the latest release isn't a rust-vX.Y.Z CLI release", async () => {
    await expect(
      codexSource.latest(fakeNet(release("rust-v0.181.0-alpha.1"))),
    ).rejects.toThrow(/Invalid string/u);
  });
});
