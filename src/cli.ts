import { Command, Options } from "@effect/cli";
import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type { Option } from "effect";
import * as clack from "@clack/prompts";
import { styleText } from "node:util";

import { spinner, status, text } from "./cliTerminal.js";
import { scaffold, templateError, getNextStepsLines } from "./InitService.js";
import {
  detectPackageManager,
  hostHasDependency,
} from "./initPackageManager.js";
import { agentCliWarning, getAgent, listAgents } from "./initAgents.js";
import type { AgentEntry } from "./initAgents.js";
import {
  getSandboxProvider,
  listSandboxProviderChoices,
  listSandboxProviders,
  sandboxProviderPreflightWarning,
} from "./initSandboxProviders.js";
import type { SandboxProviderEntry } from "./initSandboxProviders.js";
import { InitError } from "./InitError.js";
import { initInngest } from "./initInngestTemplate.js";
import { VERSION } from "./util/version.js";

// --- Init command ---

const nonInteractiveMessage = (flags: readonly string[]): string =>
  `${flags.join(", ")} ${flags.length === 1 ? "is" : "are"} required in non-interactive mode (no TTY detected).`;

/** Succeeds when `ok`; otherwise fails with an InitError carrying `message`. */
const failInitUnless = (
  ok: boolean,
  message: string,
): Effect.Effect<void, InitError> =>
  ok ? Effect.void : Effect.fail(new InitError({ message }));

/**
 * The registry entry `selectName` resolved. The flags and prompts only offer
 * registry names, so a miss is a bug; fail with an InitError naming it.
 */
const registryEntry = <T>(
  entry: T | undefined,
  what: string,
): Effect.Effect<T, InitError> =>
  entry === undefined
    ? Effect.fail(new InitError({ message: `Unknown ${what}` }))
    : Effect.succeed(entry);

/**
 * The name the user chose: the CLI flag when given, else an interactive
 * select. Without a TTY a missing flag fails fast, naming the flag; cancelling
 * the prompt aborts init.
 */
const selectName = (params: {
  readonly flag: Option.Option<string>;
  readonly flagName: string;
  readonly isInteractive: boolean;
  readonly cancelMessage: string;
  readonly prompt: clack.SelectOptions<string>;
}): Effect.Effect<string, InitError> =>
  Effect.gen(function* () {
    if (params.flag._tag === "Some") {
      return params.flag.value;
    }
    if (!params.isInteractive) {
      return yield* new InitError({
        message: nonInteractiveMessage([params.flagName]),
      });
    }
    const selected = yield* Effect.promise(() => clack.select(params.prompt));
    if (clack.isCancel(selected)) {
      return yield* new InitError({ message: params.cancelMessage });
    }
    return selected;
  });

const templateOption = Options.text("template").pipe(
  Options.withDescription(
    "Template to scaffold: blank (the default), or inngest, an Inngest app for Vercel in a new sandcastle-inngest/ directory",
  ),
  Options.optional,
);

const agentOption = Options.text("agent").pipe(
  Options.withDescription("Agent to use (e.g. claude-code)"),
  Options.optional,
);

const initModelOption = Options.text("model").pipe(
  Options.withDescription(
    "Model to use for the agent (e.g. sonnet). Defaults to the agent's default model",
  ),
  Options.optional,
);

const sandboxOption = Options.text("sandbox").pipe(
  Options.withDescription(
    `Sandbox provider to use (${listSandboxProviders()
      .map((p) => p.name)
      .join(", ")})`,
  ),
  Options.optional,
);

/** The `init` flags, as parsed. */
interface InitFlags {
  readonly template: Option.Option<string>;
  readonly agent: Option.Option<string>;
  readonly model: Option.Option<string>;
  readonly sandbox: Option.Option<string>;
}

/** Fails when a flag names something that doesn't exist. */
const validateRegistryFlags = (
  flags: InitFlags,
): Effect.Effect<void, InitError> =>
  Effect.gen(function* () {
    if (flags.template._tag === "Some") {
      const error = templateError(flags.template.value);
      yield* failInitUnless(error === undefined, error ?? "");
    }

    if (flags.sandbox._tag === "Some") {
      const names = listSandboxProviders()
        .map((p) => p.name)
        .join(", ");
      yield* failInitUnless(
        getSandboxProvider(flags.sandbox.value) !== undefined,
        `Unknown sandbox provider "${flags.sandbox.value}". Available: ${names}`,
      );
    }

    if (flags.agent._tag === "Some") {
      const names = listAgents()
        .map((a) => a.name)
        .join(", ");
      yield* failInitUnless(
        getAgent(flags.agent.value) !== undefined,
        `Unknown agent "${flags.agent.value}". Available: ${names}`,
      );
    }
  });

/** What the user chose, by flag or prompt. */
interface InitSelection {
  readonly agent: AgentEntry;
  readonly model: string;
  readonly sandboxProvider: SandboxProviderEntry;
}

const selectAgent = (
  flag: Option.Option<string>,
  isInteractive: boolean,
): Effect.Effect<AgentEntry, InitError> =>
  selectName({
    flag,
    flagName: "--agent",
    isInteractive,
    cancelMessage: "Agent selection cancelled.",
    prompt: {
      message: "Select an agent:",
      initialValue: "claude-code",
      options: listAgents().map((a) => ({
        value: a.name,
        label: a.label,
        hint: `Default model: ${a.defaultModel}`,
      })),
    },
  }).pipe(
    Effect.flatMap((name) => registryEntry(getAgent(name), `agent "${name}"`)),
  );

/**
 * No silent default sandbox provider: the user must choose. The host
 * OS's native provider is listed first and preselected.
 */
const selectSandboxProvider = (
  flag: Option.Option<string>,
  isInteractive: boolean,
): Effect.Effect<SandboxProviderEntry, InitError> => {
  const sandboxChoices = listSandboxProviderChoices(process.platform);
  const recommendedSandbox = sandboxChoices.find((c) => c.recommended);
  return selectName({
    flag,
    flagName: "--sandbox",
    isInteractive,
    cancelMessage: "Sandbox provider selection cancelled.",
    prompt: {
      message: "Select a sandbox provider:",
      ...(recommendedSandbox === undefined
        ? {}
        : { initialValue: recommendedSandbox.entry.name }),
      options: sandboxChoices.map(({ entry, recommended }) => ({
        value: entry.name,
        label: recommended ? `${entry.label} (recommended)` : entry.label,
      })),
    },
  }).pipe(
    Effect.flatMap((name) =>
      registryEntry(getSandboxProvider(name), `sandbox provider "${name}"`),
    ),
  );
};

/**
 * Validates the flags and settles every choice, by flag or prompt, before
 * anything is written. Init never asks for a template: without --template,
 * it scaffolds blank.
 */
const decideInit = (
  flags: InitFlags,
): Effect.Effect<InitSelection, InitError> =>
  Effect.gen(function* () {
    yield* validateRegistryFlags(flags);
    const isInteractive = process.stdin.isTTY === true;

    // Without a TTY, every prompt init would show must be answered by a flag.
    // Name every missing flag at once, before anything is written.
    if (!isInteractive) {
      const missing = [
        ...(flags.agent._tag === "None" ? ["--agent"] : []),
        ...(flags.sandbox._tag === "None" ? ["--sandbox"] : []),
      ];
      yield* failInitUnless(
        missing.length === 0,
        nonInteractiveMessage(missing),
      );
    }

    const agent = yield* selectAgent(flags.agent, isInteractive);
    const model =
      flags.model._tag === "Some" ? flags.model.value : agent.defaultModel;
    const sandboxProvider = yield* selectSandboxProvider(
      flags.sandbox,
      isInteractive,
    );
    return { agent, model, sandboxProvider };
  });

/**
 * Warns about host tools the chosen provider needs but doesn't find: the
 * native sandbox tool, and the agent CLI a provider running the host's own
 * programs needs.
 */
const warnHostPrerequisites = (
  selection: InitSelection,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { sandboxProvider } = selection;
    const preflightWarning = sandboxProviderPreflightWarning(sandboxProvider);
    if (preflightWarning !== undefined) {
      yield* status(preflightWarning, "warn");
    }
    if (sandboxProvider.runsHostPrograms) {
      const agentWarning = yield* agentCliWarning(
        selection.agent,
        sandboxProvider,
      );
      if (agentWarning !== undefined) {
        yield* status(agentWarning, "warn");
      }
    }
  });

/** Prints the first line plain and the rest dimmed. */
const printLines = (lines: readonly string[]): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (const [i, line] of lines.entries()) {
      yield* text(i === 0 ? line : styleText("dim", line));
    }
  });

const initCommand = Command.make(
  "init",
  {
    template: templateOption,
    agent: agentOption,
    model: initModelOption,
    sandbox: sandboxOption,
  },
  (flags) =>
    Effect.gen(function* () {
      if (
        flags.template._tag === "Some" &&
        flags.template.value === "inngest"
      ) {
        return yield* initInngest(flags);
      }
      const cwd = process.cwd();
      const selection = yield* decideInit(flags);

      const { mainFilename } = yield* spinner(
        "Scaffolding .sandcastle/ config directory...",
        scaffold(cwd, selection),
      );

      yield* warnHostPrerequisites(selection);
      yield* status("Init complete!", "success");

      const { peerDependency } = selection.sandboxProvider;
      yield* printLines(
        getNextStepsLines({
          mainFilename,
          agent: selection.agent,
          sandboxProvider: selection.sandboxProvider,
          packageManager: yield* detectPackageManager(cwd),
          hasPeerDependency:
            peerDependency !== undefined &&
            (yield* hostHasDependency(cwd, peerDependency)),
        }),
      );
    }),
);

// --- Root command ---

const rootCommand = Command.make("sandcastle", {}, () =>
  Effect.gen(function* () {
    yield* status(`Sandcastle v${VERSION}`, "info");
    yield* status("Use --help to see available commands.", "info");
  }),
);

export const sandcastle = rootCommand.pipe(
  Command.withSubcommands([initCommand]),
);

export const cli = Command.run(sandcastle, {
  name: "sandcastle",
  version: VERSION,
});
