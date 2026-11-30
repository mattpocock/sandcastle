// The one template every agent × sandbox pair page comes from. See
// ../docs-pairs-core.ts. Its output is already formatted as `npm run format`
// leaves it, so the generated-output test compares it byte for byte.

import type { AgentData, Pair, SandboxData } from "../docs-pairs-core.ts";
import { siteSlug } from "../docs-urls-core.ts";

const fence = "```";

const agentEntry = (agent: AgentData) =>
  `[\`${agent.factory}()\`](./agent-provider-api.md#${siteSlug(agent.factory)})`;

const sandboxEntry = (sandbox: SandboxData) =>
  `[\`${sandbox.factory}()\`](./sandboxes-${sandbox.id}.md#${siteSlug(sandbox.factory)})`;

/** A link to a provider's Guide, or to a step on it. */
const guideLink = (title: string, id: string, anchor = "") =>
  `[${title}](./guide-${id}.md${anchor === "" ? "" : `#${anchor}`})`;

/**
 * Where the agent's CLI comes from in this sandbox, worked out once: the image
 * init writes, the host (with the option the agent's Guide sets when nothing
 * guards the host), an image that ships it, or an `onSandboxReady` hook.
 */
type CliSource =
  | { readonly kind: "init-image" }
  | {
      readonly kind: "host";
      readonly unguardedOption: AgentData["unguardedHostOption"];
    }
  | {
      readonly kind: "image";
      readonly image: NonNullable<SandboxData["cliImages"]>[string];
    }
  | { readonly kind: "hook" };

const cliSourceOf = ({ agent, sandbox }: Pair): CliSource => {
  switch (sandbox.cliFrom) {
    case "init-image": {
      return { kind: "init-image" };
    }
    case "host": {
      return {
        kind: "host",
        unguardedOption:
          sandbox.leavesHostUnguarded === true
            ? agent.unguardedHostOption
            : undefined,
      };
    }
    case "provider-image": {
      const image = sandbox.cliImages?.[agent.id];
      return image === undefined ? { kind: "hook" } : { kind: "image", image };
    }
  }
};

/** The init step, for a sandbox provider init scaffolds. */
const initSection = (pair: Pair): string[] =>
  pair.sandbox.init
    ? [
        `## Run init

Run init from the root of your repo, with both providers:

${fence}bash
npx @ai-hero/sandcastle init --agent ${pair.agent.id} --sandbox ${pair.sandbox.id}
${fence}
${cliSourceOf(pair).kind === "init-image" ? "\nSay yes when init offers to build the image.\n" : ""}`,
      ]
    : [];

/** Where the agent's CLI comes from in this sandbox: the pair's own fact. */
const cliSection = (pair: Pair): string => {
  const { agent, sandbox, agentGuideTitle, sandboxGuideTitle } = pair;
  const installStep = guideLink(agentGuideTitle, agent.id, agent.installStep);
  const source = cliSourceOf(pair);
  switch (source.kind) {
    case "init-image": {
      return `The [image](./kinds-of-sandbox.md#image) init writes installs ${agent.cli}, as ${installStep} shows.`;
    }
    case "host": {
      const unguarded = source.unguardedOption;
      return [
        `The agent runs ${agent.cli} on your host. Install it there, as ${installStep} shows.`,
        ...(unguarded === undefined
          ? []
          : [
              `The example sets \`${unguarded.option}\`, as ${guideLink(agentGuideTitle, agent.id, unguarded.step)} advises when nothing else guards your host.`,
            ]),
      ].join("\n\n");
    }
    case "image": {
      return `${source.image.fact}, as ${guideLink(sandboxGuideTitle, sandbox.id, sandbox.cliStep)} shows.`;
    }
    case "hook": {
      return `The example installs ${agent.cli} in an \`onSandboxReady\` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from ${installStep}.`;
    }
  }
};

const example = (pair: Pair): string => {
  const { agent, sandbox } = pair;
  const source = cliSourceOf(pair);
  const unguarded = source.kind === "host" ? source.unguardedOption : undefined;
  const sandboxOptions = [
    ...(source.kind === "image" && source.image.option !== undefined
      ? [source.image.option]
      : []),
    ...(sandbox.options ?? []),
  ];
  const hook =
    source.kind === "hook"
      ? [
          "  hooks: {",
          "    sandbox: {",
          "      onSandboxReady: [",
          "        {",
          `          command: "${agent.install}",`,
          "          timeoutMs: 300_000,",
          "        },",
          "      ],",
          "    },",
          "  },",
        ]
      : [];
  return [
    `${fence}typescript`,
    "// #region imports",
    `import { run, ${agent.factory} } from "@ai-hero/sandcastle";`,
    `import { ${sandbox.factory} } from "@ai-hero/sandcastle/sandboxes/${sandbox.id}";`,
    "// #endregion",
    "",
    "await run({",
    `  agent: ${agent.factory}("${agent.model}"${unguarded === undefined ? "" : `, { ${unguarded.option}: ${unguarded.value} }`}),`,
    `  sandbox: ${sandbox.factory}(${sandboxOptions.length === 0 ? "" : `{ ${sandboxOptions.join(", ")} }`}),`,
    '  promptFile: "./.sandcastle/prompt.md",',
    ...hook,
    "});",
    fence,
  ].join("\n");
};

/** One pair page's markdown. */
export const pairPage = (pair: Pair): string => {
  const { agent, sandbox } = pair;
  return [
    `# Run ${agent.name} ${sandbox.phrase}

By the end of this page, ${agent.name} runs ${sandbox.phrase}, through ${agentEntry(agent)} and ${sandboxEntry(sandbox)}.

## Before you start

- ${guideLink(pair.agentGuideTitle, agent.id)}: installing the agent's CLI, and its login.
- ${guideLink(pair.sandboxGuideTitle, sandbox.id)}: the sandbox provider's setup and options.
`,
    ...initSection(pair),
    `## Where the agent's CLI comes from

${cliSection(pair)}
`,
    `## The complete example

${example(pair)}
`,
  ].join("\n");
};

/** The section a provider Guide ends with: a link to each of its pairs. */
export const guidePairsSection = ({
  heading,
  intro,
  links,
}: {
  readonly heading: string;
  readonly intro: string;
  readonly links: readonly { readonly label: string; readonly slug: string }[];
}): string =>
  `${heading}

${intro}

${links.map(({ label, slug }) => `- [${label}](./${slug}.md)`).join("\n")}
`;
