import { describe, expect, it, vi } from "vitest";
import type * as os from "node:os";
import { resolveIdentityMounts } from "./identityMounts.js";

vi.mock("node:fs", () => ({
  existsSync: (p: string) =>
    p === "/existing/path" || p === "/home/testuser/.cache",
}));

vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof os>();
  return {
    ...actual,
    homedir: () => "/home/testuser",
  };
});

describe("resolveIdentityMounts", () => {
  it("accepts a tilde mount that appears at its host path", () => {
    expect(
      resolveIdentityMounts("bwrap", [
        { hostPath: "~/.cache", sandboxPath: "~/.cache" },
      ]),
    ).toStrictEqual([{ hostPath: "/home/testuser/.cache", readonly: false }]);
  });

  it("accepts an absolute identity mount and keeps readonly", () => {
    expect(
      resolveIdentityMounts("seatbelt", [
        {
          hostPath: "/existing/path",
          sandboxPath: "/existing/path",
          readonly: true,
        },
      ]),
    ).toStrictEqual([{ hostPath: "/existing/path", readonly: true }]);
  });

  it("throws when sandboxPath resolves somewhere else", () => {
    expect(() =>
      resolveIdentityMounts("bwrap", [
        { hostPath: "~/.cache", sandboxPath: "/home/agent/.cache" },
      ]),
    ).toThrow(/sandboxPath must equal hostPath/iu);
  });
});
