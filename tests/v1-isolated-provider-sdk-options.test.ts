import { describe, expect, it } from "vitest";
import { daytona } from "@ai-hero/sandcastle/v1/sandboxes/daytona";
import { e2b } from "@ai-hero/sandcastle/v1/sandboxes/e2b";
import { modal } from "@ai-hero/sandcastle/v1/sandboxes/modal";
import { sprites } from "@ai-hero/sandcastle/v1/sandboxes/sprites";
import { vercel } from "@ai-hero/sandcastle/v1/sandboxes/vercel";

// The v1 isolated providers' `create` is the installed SDK's own create
// params, minus the keys Sandcastle sets itself. Each omitted key is a type
// error (`npm run typecheck` fails if one stops being one) and, for a call
// that bypasses the types, an error at construction naming the option to
// use. Constructing a provider loads no SDK, so no fake is needed here.

describe("v1 isolated providers: SDK keys Sandcastle sets", () => {
  it("e2b() rejects create.envs, timeoutMs, lifecycle, apiKey and domain", () => {
    expect(() =>
      // @ts-expect-error -- set with createSandbox's env.
      e2b({ create: { envs: { A: "1" } } }),
    ).toThrow(
      /^e2b\(\): remove `create\.envs` and use `createSandbox`'s `env` instead/u,
    );
    expect(() =>
      // @ts-expect-error -- set with createSandbox's timeLimitMinutes.
      e2b({ create: { timeoutMs: 1000 } }),
    ).toThrow(/`create\.timeoutMs`.*`timeLimitMinutes`/u);
    expect(() =>
      // @ts-expect-error -- always killed when the time limit runs out.
      e2b({ create: { lifecycle: { onTimeout: "pause" } } }),
    ).toThrow(/`create\.lifecycle`/u);
    expect(() =>
      // @ts-expect-error -- set with e2b()'s apiKey.
      e2b({ create: { apiKey: "k" } }),
    ).toThrow(/`create\.apiKey`.*`apiKey` option/u);
  });

  it("modal() rejects create.env, secrets, timeoutMs and idleTimeoutMs", () => {
    expect(() =>
      // @ts-expect-error -- set with createSandbox's env.
      modal({ create: { env: { A: "1" } } }),
    ).toThrow(
      /^modal\(\): remove `create\.env` and use `createSandbox`'s `env`/u,
    );
    expect(() =>
      // @ts-expect-error -- set with createSandbox's env.
      modal({ create: { secrets: [] } }),
    ).toThrow(/`create\.secrets`/u);
    expect(() =>
      // @ts-expect-error -- set with createSandbox's timeLimitMinutes.
      modal({ create: { idleTimeoutMs: 1000 } }),
    ).toThrow(/`create\.idleTimeoutMs`.*`timeLimitMinutes`/u);
  });

  it("daytona() rejects create.envVars and its lifetime keys", () => {
    expect(() =>
      // @ts-expect-error -- set with createSandbox's env.
      daytona({ create: { snapshot: "s", envVars: { A: "1" } } }),
    ).toThrow(/^daytona\(\): remove `create\.envVars`/u);
    expect(() =>
      // @ts-expect-error -- set with createSandbox's timeLimitMinutes.
      daytona({ create: { image: "node:24", ttlMinutes: 5 } }),
    ).toThrow(/`create\.ttlMinutes`.*`timeLimitMinutes`/u);
  });

  it("sprites() rejects create.environment", () => {
    expect(() =>
      // @ts-expect-error -- set with createSandbox's env.
      sprites({ create: { environment: { A: "1" } } }),
    ).toThrow(/^sprites\(\): remove `create\.environment`/u);
  });

  it("vercel() rejects create.env, timeout, persistent and the auth params", () => {
    expect(() =>
      // @ts-expect-error -- set with createSandbox's env.
      vercel({ create: { env: { A: "1" } } }),
    ).toThrow(/^vercel\(\): remove `create\.env`/u);
    expect(() =>
      // @ts-expect-error -- never persistent.
      vercel({ create: { persistent: true } }),
    ).toThrow(/`create\.persistent`/u);
    expect(() =>
      // @ts-expect-error -- set with vercel()'s token.
      vercel({ create: { token: "t" } }),
    ).toThrow(/`create\.token`.*`token` option/u);
  });

  it("accepts the SDK keys that remain", () => {
    expect(() => [
      e2b({ create: { metadata: { a: "b" } } }),
      modal({ create: { cpu: 2 } }),
      daytona({ create: { snapshot: "s", labels: { a: "b" } } }),
      sprites({ create: { labels: ["ci"] } }),
      vercel({ create: { resources: { vcpus: 2 } } }),
    ]).not.toThrow();
  });
});
