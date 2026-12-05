import { describe, expect, it } from "vitest";
import { daytona } from "@ai-hero/sandcastle/sandboxes/daytona";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";
import { modal } from "@ai-hero/sandcastle/sandboxes/modal";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";

// The isolated providers take the installed SDK's own create options, minus
// the keys the provider sets itself. Each omitted key is a type error
// (`npm run typecheck` fails if one stops being one) and, for a call that
// bypasses the types, an error at construction naming the option to use.
// Constructing a provider loads no SDK, so no fake is needed here.

describe("isolated providers: SDK keys Sandcastle sets", () => {
  it("e2b() rejects envs and lifecycle", () => {
    expect(() =>
      // @ts-expect-error -- set with the env option.
      e2b({ envs: { A: "1" } }),
    ).toThrow(/^e2b\(\): remove `envs` and use the `env` option instead/u);
    expect(() =>
      // @ts-expect-error -- e2b() always kills the sandbox on timeout.
      e2b({ lifecycle: { onTimeout: "pause" } }),
    ).toThrow(/^e2b\(\): remove `lifecycle` and use `timeoutMs`/u);
  });

  it("modal() rejects create.env and create.timeoutMs", () => {
    expect(() =>
      // @ts-expect-error -- set with the env option.
      modal({ create: { env: { A: "1" } } }),
    ).toThrow(
      /^modal\(\): remove `create\.env` and use the `env` option instead/u,
    );
    expect(() =>
      // @ts-expect-error -- set with the top-level timeoutMs option.
      modal({ create: { timeoutMs: 1000 } }),
    ).toThrow(
      /^modal\(\): remove `create\.timeoutMs` and use the `timeoutMs`/u,
    );
  });

  it("daytona() rejects create.envVars, from an image or a snapshot", () => {
    expect(() =>
      // @ts-expect-error -- set with the env option.
      daytona({ create: { snapshot: "s", envVars: { A: "1" } } }),
    ).toThrow(
      /^daytona\(\): remove `create\.envVars` and use the `env` option instead/u,
    );
    expect(() =>
      // @ts-expect-error -- set with the env option.
      daytona({ create: { image: "node:24", envVars: { A: "1" } } }),
    ).toThrow(/`create\.envVars`/u);
  });

  it("sprites() rejects create.environment", () => {
    expect(() =>
      // @ts-expect-error -- set with the env option.
      sprites({ create: { environment: { A: "1" } } }),
    ).toThrow(
      /^sprites\(\): remove `create\.environment` and use the `env` option instead/u,
    );
  });

  it("vercel() rejects its removed template and timeoutMs options, naming the SDK params", () => {
    expect(() =>
      // @ts-expect-error -- the SDK's image param (runtime before 5.x).
      vercel({ template: "node22" }),
    ).toThrow(/^vercel\(\): remove `template` and use `image`/u);
    expect(() =>
      // @ts-expect-error -- the SDK's timeout param.
      vercel({ timeoutMs: 1000 }),
    ).toThrow(/^vercel\(\): remove `timeoutMs` and use `timeout`/u);
  });

  it("vercel() takes @vercel/sandbox 5.x's params, which have no runtime", () => {
    // @ts-expect-error -- @vercel/sandbox 5.0.0 removed runtime for image.
    expect(vercel({ runtime: "node22" }).tag).toBe("isolated");
    expect(
      vercel({ image: "my-repo:v1", region: "fra1", architecture: "arm64" })
        .tag,
    ).toBe("isolated");
  });

  it("accepts the SDK keys that remain", () => {
    expect(() => [
      e2b({ template: "claude", metadata: { a: "b" } }),
      modal({ create: { cpu: 2, regions: ["us-east"] } }),
      daytona({ create: { snapshot: "s", labels: { a: "b" } } }),
      sprites({ create: { config: { ramMB: 2048 }, labels: ["ci"] } }),
      vercel({ timeout: 60_000, persistent: true }),
    ]).not.toThrow();
  });
});
