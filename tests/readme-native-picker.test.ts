import { readFileSync } from "node:fs";
import path from "node:path";
import { NativeSandboxUnavailableError } from "@ai-hero/sandcastle";
import type { BindMountSandboxProvider } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import { describe, expect, it } from "vitest";
import { NATIVE_PROVIDERS, skipsHere } from "./helpers/nativeProviders.js";

/**
 * The Kinds of sandbox page's one-line `process.platform` picker for the
 * native sandbox, verbatim. `pickSandbox` below holds the same line, so it typechecks against
 * the public API; the first test keeps the page and this file in step.
 */
const README_PICKER = 'process.platform === "darwin" ? seatbelt() : bwrap()';

const pickSandbox = (): BindMountSandboxProvider => {
  const sandbox = process.platform === "darwin" ? seatbelt() : bwrap();
  return sandbox;
};

const thisFile = import.meta.filename;
const page = path.resolve(
  import.meta.dirname,
  "..",
  "docs/guide/kinds-of-sandbox.md",
);

describe("docs/guide/kinds-of-sandbox.md: picking the native sandbox with process.platform", () => {
  it("is the same line on the page and in this typechecked file", () => {
    expect(readFileSync(page, "utf8")).toContain(README_PICKER);
    expect(readFileSync(thisFile, "utf8")).toContain(
      `  const sandbox = ${README_PICKER};`,
    );
  });

  describe.each(NATIVE_PROVIDERS)("on $platform", (provider) => {
    it.skipIf(skipsHere(provider))(`picks ${provider.name}`, () => {
      expect(`${pickSandbox().name}()`).toBe(provider.name);
    });
  });

  it.runIf(process.platform === "win32")(
    "throws NativeSandboxUnavailableError on Windows, pointing to WSL2",
    () => {
      expect(pickSandbox).toThrow(NativeSandboxUnavailableError);
      expect(pickSandbox).toThrow(/WSL2/u);
    },
  );
});
