// The agent × sandbox pair pages: one thin Guide per agent provider and
// sandbox provider, generated from one template (docs-pairs/template.ts) and
// a small data file per provider (docs-pairs/agents/, docs-pairs/sandboxes/).
// They render on the site but stay off the menu: toc.json lists them under
// `offMenu`. Each provider Guide ends with links to its pairs.
//
// A pair page restates nothing the two Guides own. It holds the end result,
// the complete example that combines the two, and the one fact unique to the
// pair: where the agent's CLI comes from in that sandbox.

import { guidePairsSection, pairPage } from "./docs-pairs/template.ts";

export interface AgentData {
  /** init's `--agent` value, and the agent's part of each page's slug. */
  readonly id: string;
  readonly name: string;
  /** The agent provider's export, such as `claudeCode`. */
  readonly factory: string;
  /** The model the agent's Guide uses. */
  readonly model: string;
  /** The CLI the agent runs, as prose: `the Codex CLI`. */
  readonly cli: string;
  /** The command that installs the CLI, from the agent's Guide. */
  readonly install: string;
  /** The anchor of the install step on the agent's Guide. */
  readonly installStep: string;
  /**
   * The option the agent's Guide sets when nothing else guards the host: its
   * name, its value as code (`"auto"`), and the anchor of that step.
   */
  readonly unguardedHostOption?: {
    readonly option: string;
    readonly value: string;
    readonly step: string;
  };
}

export interface SandboxData {
  /** The entry point's name (`sandboxes/<id>`), and the sandbox's part of each slug. */
  readonly id: string;
  /** The name a pair link shows on an agent's Guide. */
  readonly name: string;
  /** How a title ends: `on E2B`, `with Docker`, `without a sandbox`. */
  readonly phrase: string;
  /** The sandbox provider's export, such as `noSandbox`. */
  readonly factory: string;
  /**
   * Where the agent's CLI comes from: the image init writes, the host (with
   * a native sandbox provider, or none), or the isolated sandbox's own image.
   */
  readonly cliFrom: "init-image" | "host" | "provider-image";
  /** True when nothing but the agent's own checks guards the host. */
  readonly leavesHostUnguarded?: true;
  /** True when `sandcastle init --sandbox <id>` scaffolds this provider. */
  readonly init: boolean;
  /**
   * Options the complete example in the sandbox's Guide sets, which a run
   * needs, such as the sandbox's lifetime: each a property, `timeoutMs: 1000`.
   */
  readonly options?: readonly string[];
  /** The anchor of the step on the sandbox's Guide that says which image ships which CLI. */
  readonly cliStep?: string;
  /**
   * The isolated sandbox's images that ship an agent's CLI, by agent id: the
   * option that picks it (none for the default), and the fact, as a clause.
   */
  readonly cliImages?: Readonly<
    Record<string, { readonly option?: string; readonly fact: string }>
  >;
}

/** A pair, with the titles of its two Guides. */
export interface Pair {
  readonly agent: AgentData;
  readonly sandbox: SandboxData;
  readonly agentGuideTitle: string;
  readonly sandboxGuideTitle: string;
}

export const pairSlug = (agent: AgentData, sandbox: SandboxData): string =>
  `guide-${agent.id}-${sandbox.id}`;

export const guideSlugOf = (provider: AgentData | SandboxData): string =>
  `guide-${provider.id}`;

const titleOf = (markdown: string | undefined, slug: string): string => {
  const title = /^# (?<title>.+)$/mu.exec(markdown ?? "")?.groups?.title;
  if (title === undefined) {
    throw new Error(`docs/guide/${slug}.md has no # title`);
  }
  return title;
};

/** A Guide with its pairs section (from `heading` to the end) replaced. */
const withPairsSection = (
  markdown: string,
  heading: string,
  section: string,
): string => {
  const at = markdown.indexOf(`\n${heading}\n`);
  const body = (at === -1 ? markdown : markdown.slice(0, at)).trimEnd();
  return `${body}\n\n${section}`;
};

export const AGENT_PAIRS_HEADING = "## With each sandbox provider";
export const SANDBOX_PAIRS_HEADING = "## With each agent";

interface PairInput {
  readonly agents: readonly AgentData[];
  readonly sandboxes: readonly SandboxData[];
  /** Each provider Guide's markdown, by slug. */
  readonly guides: Readonly<Record<string, string>>;
}

/** Each provider Guide, ending with a link to each of its pairs. */
const guidesWithPairs = ({
  agents,
  sandboxes,
  guides,
}: PairInput): Record<string, string> => {
  const rewrite = ({
    provider,
    heading,
    intro,
    links,
  }: {
    provider: AgentData | SandboxData;
    heading: string;
    intro: string;
    links: { label: string; slug: string }[];
  }): [string, string] => {
    const slug = guideSlugOf(provider);
    const section = guidePairsSection({ heading, intro, links });
    return [slug, withPairsSection(guides[slug] ?? "", heading, section)];
  };
  return Object.fromEntries([
    ...agents.map((agent) =>
      rewrite({
        provider: agent,
        heading: AGENT_PAIRS_HEADING,
        intro: `Each page below holds the complete example for ${agent.name} with one sandbox provider:`,
        links: sandboxes.map((sandbox) => ({
          label: sandbox.name,
          slug: pairSlug(agent, sandbox),
        })),
      }),
    ),
    ...sandboxes.map((sandbox) =>
      rewrite({
        provider: sandbox,
        heading: SANDBOX_PAIRS_HEADING,
        intro: `Each page below holds the complete example for one agent ${sandbox.phrase}:`,
        links: agents.map((agent) => ({
          label: agent.name,
          slug: pairSlug(agent, sandbox),
        })),
      }),
    ),
  ]);
};

/**
 * Every pair page by slug, the toc's `offMenu` list, and each provider Guide
 * ending with links to its pairs.
 */
export const generatePairDocs = (
  input: PairInput,
): {
  readonly pages: Record<string, string>;
  readonly offMenu: string[];
  readonly guides: Record<string, string>;
} => {
  const titleOfGuide = (provider: AgentData | SandboxData) => {
    const slug = guideSlugOf(provider);
    return titleOf(input.guides[slug], slug);
  };
  const pages = Object.fromEntries(
    input.agents.flatMap((agent) =>
      input.sandboxes.map((sandbox) => [
        pairSlug(agent, sandbox),
        pairPage({
          agent,
          sandbox,
          agentGuideTitle: titleOfGuide(agent),
          sandboxGuideTitle: titleOfGuide(sandbox),
        }),
      ]),
    ),
  );
  return {
    pages,
    offMenu: Object.keys(pages),
    guides: guidesWithPairs(input),
  };
};
