import { describe, expect, it } from "vitest";
import { generatePairDocs } from "./docs-pairs-core.ts";
import type { AgentData, SandboxData } from "./docs-pairs-core.ts";
import { readPairInput } from "./docs-pairs.ts";

const codex: AgentData = {
  id: "codex",
  name: "Codex",
  factory: "codex",
  model: "gpt-5.4",
  cli: "the Codex CLI",
  install: "npm install -g @openai/codex",
  installStep: "2-install-the-codex-cli",
};

const pi: AgentData = {
  id: "pi",
  name: "Pi",
  factory: "pi",
  model: "claude-sonnet-4-6",
  cli: "the Pi CLI",
  install: "npm install -g @earendil-works/pi-coding-agent",
  installStep: "2-install-the-pi-cli",
};

const e2b: SandboxData = {
  id: "e2b",
  name: "E2B",
  phrase: "on E2B",
  factory: "e2b",
  cliFrom: "provider-image",
  init: false,
  options: ["timeoutMs: 60_000"],
  cliStep: "3-pick-a-template",
  ships: {
    codex: {
      option: 'template: "codex"',
      fact: 'E2B\'s `"codex"` template ships the Codex CLI',
    },
  },
};

const guides = {
  "guide-codex": "# Run Sandcastle with Codex\n\nSteps.\n",
  "guide-pi": "# Run Sandcastle with Pi\n\nSteps.\n",
  "guide-e2b": "# Run Sandcastle on E2B\n\nSteps.\n",
};

const generated = () =>
  generatePairDocs({ agents: [codex, pi], sandboxes: [e2b], guides });

describe("generatePairDocs", () => {
  it("writes one page per agent and sandbox provider, titled the way a developer searches", () => {
    const { pages, offMenu } = generated();
    expect(offMenu).toStrictEqual(["guide-codex-e2b", "guide-pi-e2b"]);
    expect(Object.keys(pages)).toStrictEqual(offMenu);
    expect(pages["guide-codex-e2b"]).toMatch(/^# Run Codex on E2B\n/u);
  });

  it("links the page to both providers' Guides and Reference entries", () => {
    const page = generated().pages["guide-codex-e2b"];
    expect(page).toContain("[Run Sandcastle with Codex](./guide-codex.md)");
    expect(page).toContain("[Run Sandcastle on E2B](./guide-e2b.md)");
    expect(page).toContain("[`codex()`](./agent-provider-api.md#codex)");
    expect(page).toContain("[`e2b()`](./sandboxes-e2b.md#e2b)");
  });

  it("starts from an image that ships the agent's CLI, when the sandbox provider has one", () => {
    const page = generated().pages["guide-codex-e2b"];
    expect(page).toContain(
      [
        "```typescript",
        "// #region imports",
        'import { run, codex } from "@ai-hero/sandcastle";',
        'import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";',
        "// #endregion",
        "",
        "await run({",
        '  agent: codex("gpt-5.4"),',
        '  sandbox: e2b({ template: "codex", timeoutMs: 60_000 }),',
        '  promptFile: "./.sandcastle/prompt.md",',
        "});",
        "```",
      ].join("\n"),
    );
    expect(page).toContain(
      'E2B\'s `"codex"` template ships the Codex CLI, as [Run Sandcastle on E2B](./guide-e2b.md#3-pick-a-template) shows.',
    );
    expect(page).not.toContain("onSandboxReady");
  });

  it("installs the agent's CLI in a sandbox hook, when no image ships it", () => {
    const page = generated().pages["guide-pi-e2b"];
    expect(page).toContain(
      [
        "  hooks: {",
        "    sandbox: {",
        "      onSandboxReady: [",
        "        {",
        '          command: "npm install -g @earendil-works/pi-coding-agent",',
        "          timeoutMs: 300_000,",
        "        },",
        "      ],",
        "    },",
        "  },",
      ].join("\n"),
    );
    expect(page).toContain("(./guide-pi.md#2-install-the-pi-cli)");
  });

  it("ends each provider Guide with links to its pairs, replacing the old list", () => {
    const first = generated().guides;
    expect(first["guide-e2b"]).toContain(
      "- [Codex](./guide-codex-e2b.md)\n- [Pi](./guide-pi-e2b.md)\n",
    );
    expect(first["guide-codex"]).toContain("- [E2B](./guide-codex-e2b.md)\n");
    const again = generatePairDocs({
      agents: [codex, pi],
      sandboxes: [e2b],
      guides: first,
    }).guides;
    expect(again).toStrictEqual(first);
  });
});

describe("the docs", () => {
  it("hold exactly the pair pages, Guide links and off-menu list the script generates (npm run docs:pairs)", () => {
    const { input, committed } = readPairInput();
    const expected = generatePairDocs(input);
    expect(committed.offMenu).toStrictEqual(expected.offMenu);
    expect(committed.pages).toStrictEqual(expected.pages);
    expect(committed.guides).toStrictEqual(expected.guides);
  });
});
