// The one template every agent × sandbox pair page comes from. See
// ../docs-pairs-core.ts. Its output is already formatted as `npm run format`
// leaves it, so the generated-output test compares it byte for byte.

import type { AgentData, Pair, SandboxData } from "../docs-pairs-core.ts";

const fence = "```";

const agentEntry = (agent: AgentData) =>
  `[\`${agent.factory}()\`](./agent-provider-api.md#${agent.factory.toLowerCase()})`;

const sandboxEntry = (sandbox: SandboxData) =>
  `[\`${sandbox.factory}()\`](./sandboxes-${sandbox.id}.md#${sandbox.factory.toLowerCase()})`;

const agentGuideLink = ({ agent, agentGuideTitle }: Pair, anchor = "") =>
  `[${agentGuideTitle}](./guide-${agent.id}.md${anchor === "" ? "" : `#${anchor}`})`;

const sandboxGuideLink = ({ sandbox, sandboxGuideTitle }: Pair, anchor = "") =>
  `[${sandboxGuideTitle}](./guide-${sandbox.id}.md${anchor === "" ? "" : `#${anchor}`})`;

/** The init step, for a sandbox provider init scaffolds. */
const initSection = ({ agent, sandbox }: Pair): string[] =>
  sandbox.init
    ? [
        `## Run init

Run init from the root of your repo, with both providers:

${fence}bash
npx @ai-hero/sandcastle init --agent ${agent.id} --sandbox ${sandbox.id}
${fence}
${sandbox.cliFrom === "init-image" ? "\nSay yes when init offers to build the image.\n" : ""}`,
      ]
    : [];

/** Where the agent's CLI comes from in this sandbox: the pair's own fact. */
const cliSection = (pair: Pair): string => {
  const { agent, sandbox } = pair;
  const installStep = agentGuideLink(pair, agent.installStep);
  switch (sandbox.cliFrom) {
    case "init-image": {
      return `The [image](./kinds-of-sandbox.md#image) init writes installs ${agent.cli}, as ${installStep} shows.`;
    }
    case "host": {
      return [
        `The agent runs ${agent.cli} on your host. Install it there, as ${installStep} shows.`,
        ...(agent.unguarded === undefined || sandbox.unguarded !== true
          ? []
          : [
              `The example sets \`${agent.unguarded.option}\`, as ${agentGuideLink(pair, agent.unguarded.step)} advises when nothing else guards your host.`,
            ]),
      ].join("\n\n");
    }
    case "provider-image": {
      const ships = sandbox.ships?.[agent.id];
      return ships === undefined
        ? `The example installs ${agent.cli} in an \`onSandboxReady\` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from ${installStep}.`
        : `${ships.fact}, as ${sandboxGuideLink(pair, sandbox.cliStep)} shows.`;
    }
  }
};

const example = ({ agent, sandbox }: Pair): string => {
  const ships =
    sandbox.cliFrom === "provider-image"
      ? sandbox.ships?.[agent.id]
      : undefined;
  const agentOptions =
    sandbox.unguarded === true ? agent.unguarded?.options : undefined;
  const sandboxOptions = [
    ...(ships?.option === undefined ? [] : [ships.option]),
    ...(sandbox.options ?? []),
  ];
  const hook =
    sandbox.cliFrom === "provider-image" && ships === undefined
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
    `  agent: ${agent.factory}("${agent.model}"${agentOptions === undefined ? "" : `, ${agentOptions}`}),`,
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

- ${agentGuideLink(pair)}: installing the agent's CLI, and its login.
- ${sandboxGuideLink(pair)}: the sandbox provider's setup and options.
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
