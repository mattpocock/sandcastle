import { FileSystem } from "@effect/platform";
import { Effect, Option, Schema } from "effect";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertBwrapUsable } from "./bwrapPreflight.js";
import { bwrapRunsHostCommand } from "./bwrapSandbox.js";
import { InitError } from "./errors.js";
import { assertSeatbeltUsable } from "./seatbeltPreflight.js";
import { seatbeltRunsHostCommand } from "./seatbeltSandbox.js";
import { SANDBOX_REPO_DIR } from "./SandboxFactory.js";

const GITIGNORE = `.env
locks/
logs/
worktrees/
`;

/**
 * Filename of the setup prompt scaffolded for the `custom` issue tracker.
 * Both the per-agent `setupCommand` and the in-scaffold sentinels point at it,
 * so it is defined once here.
 */
const SETUP_ISSUE_TRACKER_DOC = "SETUP_ISSUE_TRACKER.md";
const SETUP_ISSUE_TRACKER_PATH = `.sandcastle/${SETUP_ISSUE_TRACKER_DOC}`;

export interface TemplateMetadata {
  name: string;
  description: string;
  /**
   * Host-side npm packages the template's `main` file imports directly (e.g.
   * the planner templates import `zod` for their `<plan>` output schema). Init
   * offers to install these with the detected package manager so that
   * `npx tsx .sandcastle/main.ts` doesn't crash with ERR_MODULE_NOT_FOUND.
   */
  dependencies?: readonly string[];
}

const TEMPLATES: TemplateMetadata[] = [
  {
    name: "blank",
    description: "Bare scaffold — write your own prompt and orchestration",
  },
  {
    name: "simple-loop",
    description: "Picks issues one by one and closes them",
  },
  {
    name: "sequential-reviewer",
    description:
      "Implements issues one by one, with a code review step after each",
  },
  {
    name: "parallel-planner",
    description:
      "Plans parallelizable issues, executes on separate branches, merges",
    dependencies: ["zod"],
  },
  {
    name: "parallel-planner-with-review",
    description:
      "Plans parallelizable issues, executes with per-branch review, merges",
    dependencies: ["zod"],
  },
];

export const listTemplates = (): TemplateMetadata[] => TEMPLATES;

/**
 * Host-side npm packages the given template imports directly. Empty when the
 * template name is unknown or the template declares no extra dependencies.
 */
export const getTemplateDependencies = (
  templateName: string,
): readonly string[] =>
  TEMPLATES.find((t) => t.name === templateName)?.dependencies ?? [];

// ---------------------------------------------------------------------------
// Package manager detection (internal — not part of public API)
// ---------------------------------------------------------------------------

const PACKAGE_MANAGERS = ["npm", "pnpm", "yarn", "bun"] as const;

/** A package manager Sandcastle can detect on the host and build install commands for. */
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

// Lockfiles checked in priority order. bun.lock / bun.lockb are both valid bun
// lockfiles (text vs binary), so both map to bun.
const LOCKFILES: readonly (readonly [string, PackageManager])[] = [
  ["bun.lockb", "bun"],
  ["bun.lock", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];

const PackageJson = Schema.parseJson(
  Schema.Record({ key: Schema.String, value: Schema.Unknown }),
);

/**
 * The host project's package.json, or None when it is missing, unreadable, or
 * not a JSON object.
 */
const readHostPackageJson = (
  repoDir: string,
): Effect.Effect<
  Option.Option<Record<string, unknown>>,
  never,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pkgPath = join(repoDir, "package.json");
    const exists = yield* fs
      .exists(pkgPath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return Option.none();
    }
    const content = yield* fs
      .readFileString(pkgPath)
      .pipe(Effect.orElseSucceed(() => ""));
    return Schema.decodeUnknownOption(PackageJson)(content);
  });

/**
 * Detect the host project's package manager. An explicit corepack-style
 * `packageManager` field in package.json wins; otherwise the first matching
 * lockfile decides. Defaults to npm when nothing matches.
 */
export const detectPackageManager = (
  repoDir: string,
): Effect.Effect<PackageManager, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    // A missing or malformed package.json falls through to lockfile detection.
    const pkg = yield* readHostPackageJson(repoDir);
    const field = Option.getOrUndefined(pkg)?.["packageManager"];
    if (typeof field === "string") {
      const [name] = field.split("@");
      const match = PACKAGE_MANAGERS.find((pm) => pm === name);
      if (match) {
        return match;
      }
    }

    for (const [file, pm] of LOCKFILES) {
      const exists = yield* fs
        .exists(join(repoDir, file))
        .pipe(Effect.orElseSucceed(() => false));
      if (exists) {
        return pm;
      }
    }

    return "npm";
  });

// ---------------------------------------------------------------------------
// Node major detection (internal — not part of public API)
// ---------------------------------------------------------------------------

/** The Node major init's image uses when the project names no single one. */
const DEFAULT_NODE_MAJOR = 22;

/**
 * The Node majors with a `node:<major>-bookworm` image on Docker Hub. A major
 * missing here falls back to {@link DEFAULT_NODE_MAJOR}, so the generated
 * image always builds.
 */
const BOOKWORM_NODE_MAJORS: ReadonlySet<number> = new Set([
  16, 18, 20, 21, 22, 23, 24, 25, 26,
]);

/** `24`, `v24.1.0`, `24.x`, `^24`, `~24.1`, `=24`: one comparator in one major. */
const SINGLE_MAJOR_SPEC =
  /^[\^~=]?\s*v?(?<major>\d+)(?:\.(?:\d+|[xX*])){0,2}$/u;

/** `>=24 <25`, `>=24.1.0 <25.0.0`: a lower bound in one major, capped at the next. */
const BOUNDED_MAJOR_SPEC =
  /^>=\s*v?(?<major>\d+)(?:\.\d+){0,2}\s+<\s*v?(?<next>\d+)(?:\.0){0,2}$/u;

/** The major a version spec pins, ignoring whether it has an image. */
const pinnedMajor = (spec: string): number | undefined => {
  const single = SINGLE_MAJOR_SPEC.exec(spec);
  if (single) {
    return Number(single.groups?.["major"]);
  }
  const bounded = BOUNDED_MAJOR_SPEC.exec(spec);
  const major = Number(bounded?.groups?.["major"]);
  if (Number(bounded?.groups?.["next"]) === major + 1) {
    return major;
  }
  return undefined;
};

/**
 * The single Node major a version spec (an `engines.node` range, or the
 * contents of `.nvmrc` or `.node-version`) pins, when it has a bookworm image.
 * Undefined for anything that names no single major: ranges that span majors,
 * aliases such as `lts/*` or `node`, and majors with no bookworm image.
 */
const parseNodeMajor = (spec: string): number | undefined => {
  const major = pinnedMajor(spec.trim());
  return major !== undefined && BOOKWORM_NODE_MAJORS.has(major)
    ? major
    : undefined;
};

/** A file's contents, or undefined when it is missing or unreadable. */
const readOptionalFile = (
  path: string,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs
      .readFileString(path)
      .pipe(Effect.orElseSucceed(() => undefined));
  });

/**
 * The Node major for init's generated image: the first of `package.json`
 * `engines.node`, `.nvmrc` and `.node-version` that names a single major with
 * a bookworm image, else {@link DEFAULT_NODE_MAJOR}.
 */
const detectNodeMajor = (
  repoDir: string,
): Effect.Effect<number, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const engines = Option.getOrUndefined(
      yield* readHostPackageJson(repoDir),
    )?.["engines"];
    const enginesNode =
      typeof engines === "object" && engines !== null && "node" in engines
        ? engines.node
        : undefined;
    const specs = [
      typeof enginesNode === "string" ? enginesNode : undefined,
      yield* readOptionalFile(join(repoDir, ".nvmrc")),
      yield* readOptionalFile(join(repoDir, ".node-version")),
    ];
    for (const spec of specs) {
      const major = spec === undefined ? undefined : parseNodeMajor(spec);
      if (major !== undefined) {
        return major;
      }
    }
    return DEFAULT_NODE_MAJOR;
  });

/** Build the command that adds a runtime dependency for the given package manager. */
export const addDependencyCommand = (
  packageManager: PackageManager,
  pkg: string,
): string => {
  switch (packageManager) {
    case "pnpm": {
      return `pnpm add ${pkg}`;
    }
    case "yarn": {
      return `yarn add ${pkg}`;
    }
    case "bun": {
      return `bun add ${pkg}`;
    }
    case "npm": {
      return `npm install ${pkg}`;
    }
  }
};

/** Build the command that runs a package.json script for the given package manager. */
const runScriptCommand = (
  packageManager: PackageManager,
  script: string,
): string => `${packageManager} run ${script}`;

/** Build the command that installs all dependencies for the given package manager. */
const installCommand = (packageManager: PackageManager): string =>
  `${packageManager} install`;

/** package.json's `scripts` map; anything else counts as no scripts. */
const PackageScripts = Schema.Record({
  key: Schema.String,
  value: Schema.Unknown,
});

/** package.json scripts the scaffolded prompts run as checks, in order. */
const CHECK_SCRIPTS = ["typecheck", "test"] as const;

/**
 * The project commands init writes into the scaffold. Init only writes what
 * the host's package.json backs: no package.json, no commands.
 */
export interface ProjectCommands {
  /** The sandbox install hook's command, or undefined to write no install. */
  readonly install: string | undefined;
  /** The checks the prompts run before committing (may be empty). */
  readonly checks: readonly string[];
}

/**
 * Work out the install and check commands from the host's package.json: the
 * detected package manager's install, and a run command for each of its
 * `typecheck` and `test` scripts that exists.
 */
const detectProjectCommands = (
  repoDir: string,
): Effect.Effect<ProjectCommands, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const pkg = yield* readHostPackageJson(repoDir);
    if (Option.isNone(pkg)) {
      return { install: undefined, checks: [] };
    }
    const packageManager = yield* detectPackageManager(repoDir);
    const scripts = Schema.decodeUnknownOption(PackageScripts)(
      pkg.value["scripts"],
    );
    const hasScript = (name: string): boolean =>
      Option.isSome(scripts) && typeof scripts.value[name] === "string";
    return {
      install: installCommand(packageManager),
      checks: CHECK_SCRIPTS.filter((name) => hasScript(name)).map((name) =>
        runScriptCommand(packageManager, name),
      ),
    };
  });

/**
 * Whether the host package.json already declares `pkg` in any of its dependency
 * maps. Used so init doesn't offer to install something already present.
 */
export const hostHasDependency = (
  repoDir: string,
  pkg: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const parsed = yield* readHostPackageJson(repoDir);
    if (Option.isNone(parsed)) {
      return false;
    }
    const depMaps = [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ];
    return depMaps.some((key) => {
      const deps = parsed.value[key];
      return typeof deps === "object" && deps !== null && pkg in deps;
    });
  });

// ---------------------------------------------------------------------------
// Agent registry (internal — not part of public API)
// ---------------------------------------------------------------------------

export interface AgentEntry {
  readonly name: string;
  readonly label: string;
  readonly defaultModel: string;
  readonly factoryImport: string;
  /** The agent's Dockerfile, with `{{NODE_MAJOR}}` standing for the project's Node major. */
  readonly dockerfileTemplate: string;
  /** Lines to include in the generated `.env.example` for this agent's API key. */
  readonly envExample: string;
  /**
   * Copy-pasteable interactive command that feeds the custom-issue-tracker
   * setup prompt to this agent's CLI on the host. Printed in init's next steps
   * when the `custom` issue tracker is selected. Runs on the host (the
   * sandbox image isn't built yet), so the user must have the CLI installed.
   */
  readonly setupCommand: string;
  /**
   * The agent's CLI on the host: the executable a native sandbox provider
   * runs from the host `PATH`, and the command that installs it. Init warns
   * with `install` when a native provider is chosen and `command` is missing.
   */
  readonly hostCli: { readonly command: string; readonly install: string };
}

/**
 * Stands for the project's Node major in each agent's `dockerfileTemplate`;
 * init swaps in what `detectNodeMajor` reads.
 */
const NODE_MAJOR = "{{NODE_MAJOR}}";

const CLAUDE_CODE_DOCKERFILE = `FROM node:${NODE_MAJOR}-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node
USER \${AGENT_UID}:\${AGENT_GID}

# Install Claude Code CLI
RUN curl -fsSL https://claude.ai/install.sh | bash

# Add Claude to PATH
ENV PATH="/home/agent/.local/bin:$PATH"

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const PI_DOCKERFILE = `FROM node:${NODE_MAJOR}-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node

# Install pi coding agent (run as root before USER agent)
RUN npm install -g @earendil-works/pi-coding-agent

USER \${AGENT_UID}:\${AGENT_GID}

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const CODEX_DOCKERFILE = `FROM node:${NODE_MAJOR}-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node

# Install Codex CLI (run as root before USER agent)
RUN npm install -g @openai/codex

USER \${AGENT_UID}:\${AGENT_GID}

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const CURSOR_DOCKERFILE = `FROM node:${NODE_MAJOR}-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node
USER \${AGENT_UID}:\${AGENT_GID}

# Install Cursor Agent CLI
RUN curl https://cursor.com/install -fsS | bash

# Add Cursor CLI to PATH
ENV PATH="/home/agent/.local/bin:$PATH"

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const OPENCODE_DOCKERFILE = `FROM node:${NODE_MAJOR}-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node

# Install OpenCode CLI (run as root before USER agent)
RUN npm install -g opencode-ai@latest

USER \${AGENT_UID}:\${AGENT_GID}

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const COPILOT_DOCKERFILE = `FROM node:${NODE_MAJOR}-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node

# Install GitHub Copilot CLI (run as root before USER agent)
RUN npm install -g @github/copilot

USER \${AGENT_UID}:\${AGENT_GID}

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const VIBE_DOCKERFILE = `FROM node:${NODE_MAJOR}-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node
USER \${AGENT_UID}:\${AGENT_GID}

# Install Mistral Vibe with uv, which brings the Python it needs
RUN curl -LsSf https://astral.sh/uv/install.sh | sh \\
  && /home/agent/.local/bin/uv tool install --python 3.12 mistral-vibe

# Add uv and Vibe to PATH
ENV PATH="/home/agent/.local/bin:$PATH"

# Turn off Vibe's telemetry, and its update checks in a disposable sandbox
RUN mkdir -p /home/agent/.vibe && printf '%s\\n' \\
  'enable_telemetry = false' \\
  'enable_update_checks = false' \\
  'enable_auto_update = false' \\
  > /home/agent/.vibe/config.toml

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const AGENT_REGISTRY: AgentEntry[] = [
  {
    name: "claude-code",
    label: "Claude Code",
    defaultModel: "opus",
    factoryImport: "claudeCode",
    dockerfileTemplate: CLAUDE_CODE_DOCKERFILE,
    envExample: `# Claude Code OAuth token — get one by running \`claude setup-token\` on your host.
# Lets the agent use your Claude subscription instead of an API key.
CLAUDE_CODE_OAUTH_TOKEN=
# Or use an Anthropic API key instead — uncomment and fill in:
# ANTHROPIC_API_KEY=`,
    setupCommand: `claude "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "claude",
      install: "curl -fsSL https://claude.ai/install.sh | bash",
    },
  },
  {
    name: "pi",
    label: "Pi",
    defaultModel: "anthropic/sonnet",
    factoryImport: "pi",
    dockerfileTemplate: PI_DOCKERFILE,
    envExample: `# Anthropic API key
ANTHROPIC_API_KEY=`,
    setupCommand: `pi "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "pi",
      install: "npm install -g @earendil-works/pi-coding-agent",
    },
  },
  {
    name: "codex",
    label: "Codex",
    defaultModel: "gpt-5.4",
    factoryImport: "codex",
    dockerfileTemplate: CODEX_DOCKERFILE,
    envExample: `# OpenAI API key from platform.openai.com (\`codex exec\` reads CODEX_API_KEY)
CODEX_API_KEY=`,
    setupCommand: `codex "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "codex",
      install: "npm install -g @openai/codex",
    },
  },
  {
    name: "cursor",
    label: "Cursor",
    defaultModel: "composer-2",
    factoryImport: "cursor",
    dockerfileTemplate: CURSOR_DOCKERFILE,
    envExample: `# Cursor API key (recommended)
# You can also pass --api-key directly to the agent CLI.
CURSOR_API_KEY=`,
    setupCommand: `agent "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "agent",
      install: "curl https://cursor.com/install -fsS | bash",
    },
  },
  {
    name: "opencode",
    label: "OpenCode",
    defaultModel: "opencode/big-pickle",
    factoryImport: "opencode",
    dockerfileTemplate: OPENCODE_DOCKERFILE,
    envExample: `# OpenCode API key
OPENCODE_API_KEY=`,
    setupCommand: `opencode --prompt "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "opencode",
      install: "npm install -g opencode-ai@latest",
    },
  },
  {
    name: "copilot",
    label: "GitHub Copilot CLI",
    defaultModel: "claude-sonnet-5.5",
    factoryImport: "copilot",
    dockerfileTemplate: COPILOT_DOCKERFILE,
    envExample: `# GitHub token with the "Copilot Requests" permission
# (a fine-grained PAT, or any token from \`gh auth login\`).
# Copilot CLI reads COPILOT_GITHUB_TOKEN first, then GH_TOKEN, then GITHUB_TOKEN,
# so this key is used even when GH_TOKEN is set for the issue tracker.
COPILOT_GITHUB_TOKEN=`,
    setupCommand: `copilot -i "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "copilot",
      install: "npm install -g @github/copilot",
    },
  },
  {
    name: "vibe",
    label: "Mistral Vibe",
    defaultModel: "mistral-large-4-0",
    factoryImport: "vibe",
    dockerfileTemplate: VIBE_DOCKERFILE,
    envExample: `# Mistral API key from https://console.mistral.ai
MISTRAL_API_KEY=`,
    setupCommand: `vibe "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "vibe",
      install: "uv tool install mistral-vibe",
    },
  },
];

export const listAgents = (): AgentEntry[] => AGENT_REGISTRY;

/**
 * What init warns a native-provider user whose agent CLI the sandbox won't
 * run, or undefined when it will. A native sandbox runs the host's own agent
 * CLI from the host `PATH`, but refuses some of its dirs (see
 * `hostPathToolchain.ts`), so a CLI found only there is as good as missing:
 * without one it can run, the first run fails inside the sandbox.
 */
export const agentCliWarning = (
  agent: AgentEntry,
  sandboxProvider: SandboxProviderEntry,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem> =>
  (
    sandboxProvider.runsHostCommand?.(agent.hostCli.command) ??
    Effect.succeed(true)
  ).pipe(
    Effect.map((runs) =>
      runs
        ? undefined
        : `The ${agent.label} CLI (\`${agent.hostCli.command}\`) isn't on your PATH, and ${sandboxProvider.name}() runs the host's own agent CLI. Install it with: ${agent.hostCli.install}`,
    ),
  );

// ---------------------------------------------------------------------------
// Issue tracker registry (internal — not part of public API)
// ---------------------------------------------------------------------------

export interface IssueTrackerEntry {
  readonly name: string;
  readonly label: string;
  readonly templateArgs: {
    readonly LIST_TASKS_COMMAND: string;
    readonly VIEW_TASK_COMMAND: string;
    readonly CLOSE_TASK_COMMAND: string;
    readonly ISSUE_TRACKER_TOOLS: string;
  };
  /** Lines to append to `.env.example` for this issue tracker, or empty string if none needed. */
  readonly envExample: string;
  /**
   * TypeScript source for a `sandboxOptions` object literal (comment included)
   * that the scaffolded main file passes to every sandbox provider call, or
   * undefined to leave the calls bare. For trackers whose state must reach
   * every sandbox, including worktree sandboxes, which get tracked files only.
   */
  readonly sandboxOptions?: string;
  /**
   * The `sandboxOptions` source for a native provider, which shows every
   * path at its host path, so mounts must be identity mounts. Falls back to
   * `sandboxOptions` when unset.
   */
  readonly nativeSandboxOptions?: string;
}

const GITHUB_CLI_TOOLS = `# Install GitHub CLI
RUN curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \\
  | dd of=/usr/share/keyrings/githubcli-archive-keyring.gpg \\
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \\
  | tee /etc/apt/sources.list.d/github-cli.list > /dev/null \\
  && apt-get update && apt-get install -y gh \\
  && rm -rf /var/lib/apt/lists/*`;

// The bd release baked into the beads image. 1.0.4 is the first release whose
// embedded backend lets several bd processes open one database at once (the
// parallel templates' sandboxes plus the host); 1.3.4 is the release this
// scaffold was verified with. bd's linux release binaries link only against
// libc, so the image needs no extra system packages for it.
const BEADS_VERSION = "1.3.4";

// Every sandbox, including worktree sandboxes, mounts the host's .beads/ and
// points bd at it, so all phases share the one issue database.
const BEADS_SANDBOX_DIR = "/home/agent/host-beads";
const BEADS_SANDBOX_OPTIONS = `// Beads keeps its database in .beads/, which git ignores, so a worktree
// sandbox never gets it. Mount the host's .beads/ into every sandbox and point
// bd at it, so every phase reads and closes issues in the one shared database.
// Run this file from the repo root (hostPath is relative to the cwd).
const sandboxOptions = {
  mounts: [{ hostPath: ".beads", sandboxPath: "${BEADS_SANDBOX_DIR}" }],
  env: { BEADS_DIR: "${BEADS_SANDBOX_DIR}" },
};`;

// A native sandbox shows every path at its host path, so the host's .beads/
// appears at its own absolute path, and bd (the host's own) is pointed there.
const BEADS_NATIVE_SANDBOX_OPTIONS = `// Beads keeps its database in .beads/, which git ignores, so a worktree
// sandbox never gets it. Mount the host's .beads/ into every sandbox, at its
// own path, and point bd at it, so every phase reads and closes issues in the
// one shared database. Run this file from the repo root.
const beadsDir = \`\${process.cwd()}/.beads\`;
const sandboxOptions = {
  mounts: [{ hostPath: beadsDir, sandboxPath: beadsDir }],
  env: { BEADS_DIR: beadsDir },
};`;

const BEADS_TOOLS = `# Pinned bd release. Every sandbox opens your host's beads database (see
# sandboxOptions in main), so keep this equal to the host's \`bd version\`.
ARG BEADS_VERSION=${BEADS_VERSION}
RUN ARCH=$(dpkg --print-architecture) \\
  && BEADS_TARBALL="beads_\${BEADS_VERSION}_linux_\${ARCH}.tar.gz" \\
  && BEADS_URL="https://github.com/gastownhall/beads/releases/download/v\${BEADS_VERSION}" \\
  && cd /tmp \\
  && curl -fsSLO "\${BEADS_URL}/\${BEADS_TARBALL}" \\
  && curl -fsSL "\${BEADS_URL}/checksums.txt" | grep " \${BEADS_TARBALL}$" | sha256sum -c - \\
  && tar -xzf "\${BEADS_TARBALL}" -C /usr/local/bin bd \\
  && rm "\${BEADS_TARBALL}" \\
  && bd version

RUN corepack enable`;

/** `bd version` prints `bd version 1.3.2 (<commit>)`; returns `1.3.2`. */
/**
 * What running `bd version` on the host found: no bd on the PATH, a bd that
 * failed (exited non-zero, crashed, or printed no version), with what it
 * said, or a bd and its version.
 */
export type HostBd =
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Failed"; readonly output: string }
  | { readonly _tag: "Found"; readonly version: string };

export const parseBdVersion = (output: string): string | undefined =>
  /\bbd version v?(?<version>\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)\b/u.exec(
    output,
  )?.groups?.version;

/** Compares `x.y.z` versions; a pre-release (`1.3.2-rc.1`) sorts below its release. */
const compareVersions = (a: string, b: string): number => {
  const [coreA = "", preA] = a.split("-", 2);
  const [coreB = "", preB] = b.split("-", 2);
  const pa = coreA.split(".").map(Number);
  const pb = coreB.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return Number(preA === undefined) - Number(preB === undefined);
};

/**
 * What init warns a beads user about the host's bd, or undefined when it
 * matches the image's. Every beads sandbox opens the host's .beads/ with the
 * image's pinned bd. A newer bd migrates the database, after which an older
 * host bd can't create issues (`fk_events_issue`, or "Your bd binary is
 * stale"). init doesn't pin the image to the host's bd instead: the scaffold's
 * BEADS_DIR mount is verified on 1.3.4 only, and bd 1.2.2 with it silently
 * reads an empty database.
 */
export const beadsVersionWarning = (hostBd: HostBd): string | undefined => {
  if (hostBd._tag === "Found" && hostBd.version === BEADS_VERSION) {
    return undefined;
  }
  const shared = `the image installs bd ${BEADS_VERSION}, and every sandbox opens your .beads/ with it`;
  switch (hostBd._tag) {
    case "Missing": {
      return `bd isn't on your PATH, and ${shared}. Use bd ${BEADS_VERSION} on the host too, or an older host bd can no longer create issues once a sandbox has opened the database.`;
    }
    case "Failed": {
      return `\`bd version\` failed on your host, and ${shared}. Fix the host's bd and run bd ${BEADS_VERSION} there too, or an older host bd can no longer create issues once a sandbox has opened the database.${hostBd.output === "" ? "" : ` bd said:\n${hostBd.output}`}`;
    }
    case "Found": {
      if (compareVersions(hostBd.version, BEADS_VERSION) < 0) {
        return `Your host runs bd ${hostBd.version}, but ${shared}. bd ${BEADS_VERSION} migrates the database, after which host bd ${hostBd.version} can no longer create issues in it. Upgrade the host's bd to ${BEADS_VERSION} before you run.`;
      }
      return `Your host runs bd ${hostBd.version}, but ${shared}, and an older bd can't safely write a database a newer one has migrated. Set ARG BEADS_VERSION in the Dockerfile to ${hostBd.version} and rebuild the image, or use bd ${BEADS_VERSION} on the host.`;
    }
  }
};

// Sentinels baked into the scaffold for the `custom` issue tracker. The
// project ships deliberately broken-until-configured; the setup agent finds
// and replaces these markers in place (see SETUP_ISSUE_TRACKER.md). Defined as
// shared constants so the registry entry and the setup doc stay in sync.
const CUSTOM_LIST_TASKS_SENTINEL = `echo 'No issue tracker configured — run ${SETUP_ISSUE_TRACKER_PATH} through your coding agent.' >&2; exit 1`;
const CUSTOM_VIEW_TASK_MARKER = `<view command — see ${SETUP_ISSUE_TRACKER_PATH}>`;
const CUSTOM_CLOSE_TASK_MARKER = `<close command — see ${SETUP_ISSUE_TRACKER_PATH}>`;
const CUSTOM_TRACKER_TOOLS = `# TODO: install your issue tracker's CLI here. See ${SETUP_ISSUE_TRACKER_PATH}`;
const CUSTOM_ENV_EXAMPLE = `# TODO: add any env vars your issue tracker needs (e.g. an API token).
# See ${SETUP_ISSUE_TRACKER_PATH}`;

// A non-empty tuple type, so `[0]` (the default) is known to exist.
const ISSUE_TRACKER_REGISTRY: [IssueTrackerEntry, ...IssueTrackerEntry[]] = [
  {
    name: "github-issues",
    label: "GitHub Issues",
    templateArgs: {
      LIST_TASKS_COMMAND: `gh issue list --state open --label Sandcastle --limit 100 --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'`,
      VIEW_TASK_COMMAND: "gh issue view <ID>",
      CLOSE_TASK_COMMAND: `gh issue close <ID> --comment "Completed by Sandcastle"`,
      ISSUE_TRACKER_TOOLS: GITHUB_CLI_TOOLS,
    },
    envExample: `# GitHub personal access token — the agent uses it to read and manage GitHub Issues
# Create a fine-grained token: https://github.com/settings/personal-access-tokens/new
# Required repository permissions: Issues (Read and write) and Metadata (Read)
# If your prompts have the agent push branches or open pull requests, also grant
# Contents (Read and write) and Pull requests (Read and write)
GH_TOKEN=
# GitHub Enterprise Server hostname, e.g. github.example.com. Leave blank for github.com.
GH_HOST=
# GitHub Enterprise Server only: uncomment and put the token here instead of GH_TOKEN
# GH_ENTERPRISE_TOKEN=`,
  },
  {
    name: "beads",
    label: "Beads",
    templateArgs: {
      LIST_TASKS_COMMAND: "bd ready --json",
      VIEW_TASK_COMMAND: "bd show <ID>",
      CLOSE_TASK_COMMAND: `bd close <ID> --reason="Completed by Sandcastle"`,
      ISSUE_TRACKER_TOOLS: BEADS_TOOLS,
    },
    envExample: "",
    sandboxOptions: BEADS_SANDBOX_OPTIONS,
    nativeSandboxOptions: BEADS_NATIVE_SANDBOX_OPTIONS,
  },
  {
    name: "custom",
    label: "Custom",
    templateArgs: {
      // The only real shell expression: PromptPreprocessor fails the run on a
      // non-zero exit and surfaces stderr, so this is the single enforcement
      // point that keeps the scaffold broken until the user configures it.
      LIST_TASKS_COMMAND: CUSTOM_LIST_TASKS_SENTINEL,
      // Inline text markers — replaced by the setup agent, never executed.
      VIEW_TASK_COMMAND: CUSTOM_VIEW_TASK_MARKER,
      CLOSE_TASK_COMMAND: CUSTOM_CLOSE_TASK_MARKER,
      ISSUE_TRACKER_TOOLS: CUSTOM_TRACKER_TOOLS,
    },
    envExample: CUSTOM_ENV_EXAMPLE,
  },
];

export const listIssueTrackers = (): IssueTrackerEntry[] =>
  ISSUE_TRACKER_REGISTRY;

export const getIssueTracker = (name: string): IssueTrackerEntry | undefined =>
  ISSUE_TRACKER_REGISTRY.find((b) => b.name === name);

export const getAgent = (name: string): AgentEntry | undefined =>
  AGENT_REGISTRY.find((a) => a.name === name);

// ---------------------------------------------------------------------------
// Sandbox provider registry (internal — not part of public API)
// ---------------------------------------------------------------------------

/** How init scaffolds and builds the image an image-based provider runs. */
export interface SandboxProviderImage {
  /** Filename written to .sandcastle/ (e.g. "Dockerfile" or "Containerfile") */
  readonly containerfileName: string;
  /** CLI namespace for build/remove commands (e.g. "docker" or "podman") */
  readonly cliNamespace: string;
}

export interface SandboxProviderEntry {
  readonly name: string;
  readonly label: string;
  /**
   * The provider's image, or undefined for a provider that runs without one.
   * Every image-specific init step (containerfile scaffold, build-image
   * prompt and flag, `imageName` rewrite, build-image next step, beads
   * version warning) runs only when this is set.
   */
  readonly image?: SandboxProviderImage;
  /**
   * The one host OS a native provider runs on. Set only for native
   * providers, which init offers first (and preselects) on that OS and
   * doesn't offer on any other. `--sandbox <name>` still accepts it anywhere.
   */
  readonly nativePlatform?: NodeJS.Platform;
  /**
   * The native provider's construction check: throws
   * `NativeSandboxUnavailableError` (whose message names the fix) when the
   * host can't run the provider. Init runs it and warns, but still scaffolds.
   */
  readonly preflight?: () => void;
  /**
   * The native provider's check that it can run a host command from the host
   * `PATH`, by the same rules it mounts the host toolchain with. Init checks
   * the agent CLI with it, so it counts the CLI as found only when it runs.
   */
  readonly runsHostCommand?: (
    command: string,
  ) => Effect.Effect<boolean, never, FileSystem.FileSystem>;
}

// A non-empty tuple type, so `[0]` (the default) is known to exist.
const SANDBOX_PROVIDER_REGISTRY: [
  SandboxProviderEntry,
  ...SandboxProviderEntry[],
] = [
  {
    name: "docker",
    label: "Docker",
    image: { containerfileName: "Dockerfile", cliNamespace: "docker" },
  },
  {
    name: "podman",
    label: "Podman",
    image: { containerfileName: "Containerfile", cliNamespace: "podman" },
  },
  {
    name: "bwrap",
    label: "Bubblewrap",
    nativePlatform: "linux",
    preflight: assertBwrapUsable,
    runsHostCommand: bwrapRunsHostCommand,
  },
  {
    name: "seatbelt",
    label: "Seatbelt",
    nativePlatform: "darwin",
    preflight: assertSeatbeltUsable,
    runsHostCommand: seatbeltRunsHostCommand,
  },
];

export const listSandboxProviders = (): SandboxProviderEntry[] =>
  SANDBOX_PROVIDER_REGISTRY;

/**
 * The providers init's interactive prompt offers on `platform`, in order: the
 * host's native provider first (the one to preselect, marked recommended),
 * then the image-based ones. Other OSes' native providers aren't offered.
 */
export const listSandboxProviderChoices = (
  platform: NodeJS.Platform,
): {
  readonly entry: SandboxProviderEntry;
  readonly recommended: boolean;
}[] => {
  const native = SANDBOX_PROVIDER_REGISTRY.filter(
    (p) => p.nativePlatform === platform,
  );
  const others = SANDBOX_PROVIDER_REGISTRY.filter(
    (p) => p.nativePlatform === undefined,
  );
  return [
    ...native.map((entry) => ({ entry, recommended: true })),
    ...others.map((entry) => ({ entry, recommended: false })),
  ];
};

/**
 * Why the host can't run `sandboxProvider`, as a warning naming the fix, or
 * undefined when it can (or the provider has no host check).
 */
export const sandboxProviderPreflightWarning = (
  sandboxProvider: SandboxProviderEntry,
): string | undefined => {
  try {
    sandboxProvider.preflight?.();
    return undefined;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return `This host can't run ${sandboxProvider.name}() yet, so the scaffolded main file fails until you fix it. ${reason}`;
  }
};

export const getSandboxProvider = (
  name: string,
): SandboxProviderEntry | undefined =>
  SANDBOX_PROVIDER_REGISTRY.find((p) => p.name === name);

// ---------------------------------------------------------------------------
// Next steps
// ---------------------------------------------------------------------------

/** Notes under the "set the env vars" next step, for the agent and tracker. */
const envNotes = (
  issueTracker: IssueTrackerEntry,
  agent: AgentEntry,
  sandboxProvider: SandboxProviderEntry,
): string[] => [
  ...(agent.name === "claude-code"
    ? [
        "   To use your Claude subscription instead of an API key, run `claude setup-token` on your host and paste the result into CLAUDE_CODE_OAUTH_TOKEN.",
      ]
    : []),
  // A native sandbox hides the host's gh login, so gh authenticates only
  // from the env Sandcastle passes in.
  ...(issueTracker.name === "github-issues" &&
  sandboxProvider.image === undefined
    ? [
        `   ${sandboxProvider.name}() hides your host's \`gh\` login from the agent, so put a GH_TOKEN in .sandcastle/.env for \`gh\` to use.`,
      ]
    : []),
];

/**
 * The custom issue tracker scaffolds a broken-until-configured project, so
 * its next steps are about running the setup prompt — not the template's
 * normal "set env vars and go" flow.
 */
const customTrackerNextSteps = (
  agent: AgentEntry,
  sandboxProvider: SandboxProviderEntry,
): string[] => {
  const hasImage = sandboxProvider.image !== undefined;
  return [
    "Next steps:",
    "1. Your custom issue tracker isn't wired up yet — runs hard-fail until you configure it.",
    `2. Feed the setup prompt to ${agent.label} on your host to finish wiring it up:`,
    `   ${agent.setupCommand}`,
    hasImage
      ? `   (Runs on the host — you need the ${agent.label} CLI installed locally, since the sandbox image isn't built yet.)`
      : `   (Runs on the host — you need the ${agent.label} CLI installed locally.)`,
    hasImage
      ? `3. Follow .sandcastle/${SETUP_ISSUE_TRACKER_DOC} to edit the scaffolded files in place, build the image, and verify.`
      : `3. Follow .sandcastle/${SETUP_ISSUE_TRACKER_DOC} to edit the scaffolded files in place and verify.`,
  ];
};

/** The blank template's next steps: env vars, prompt, then the main file. */
const blankTemplateNextSteps = ({
  mainFilename,
  notes,
  runSteps,
}: {
  readonly mainFilename: string;
  /** Lines under the env-var step (see `envNotes`). */
  readonly notes: readonly string[];
  /** The steps that start the agent: an optional script step, then the run. */
  readonly runSteps: readonly string[];
}): string[] => [
  "Next steps:",
  `1. Set the required env vars in .sandcastle/.env (see .sandcastle/.env.example)`,
  ...notes,
  "2. Read and customize .sandcastle/prompt.md to describe what you want the agent to do",
  `3. Customize .sandcastle/${mainFilename} — it uses the JS API (\`run()\`) to control how the agent runs`,
  ...runSteps.map((text, i) => `${i + 4}. ${text}`),
];

/**
 * The step that adds a `sandcastle` script to package.json, or undefined
 * without a package.json.
 */
const addScriptStep = (
  mainFilename: string,
  hasPackageJson: boolean,
): string | undefined =>
  hasPackageJson
    ? `Add "sandcastle": "npx tsx .sandcastle/${mainFilename}" to your package.json scripts`
    : undefined;

/**
 * The step that starts the agent: the `sandcastle` script, run with the
 * detected package manager, or without a package.json the main file itself,
 * through `npx tsx`.
 */
const runStep = (
  mainFilename: string,
  packageManager: PackageManager,
  hasPackageJson: boolean,
): string => {
  const command = hasPackageJson
    ? runScriptCommand(packageManager, "sandcastle")
    : `npx tsx .sandcastle/${mainFilename}`;
  return `Run \`${command}\` to start the agent`;
};

/**
 * What a non-npm project must add to the image so its install hook runs, or
 * "" when nothing is needed. The image ships only npm (#177); the beads image
 * already enables corepack, and a native sandbox runs the host's own tools.
 */
const imagePackageManagerNote = (
  packageManager: PackageManager,
  issueTracker: IssueTrackerEntry,
  sandboxProvider: SandboxProviderEntry,
): string => {
  const { image } = sandboxProvider;
  if (image === undefined || packageManager === "npm") {
    return "";
  }
  const file = `.sandcastle/${image.containerfileName}`;
  if (packageManager === "bun") {
    return `. The image has no bun: install it in ${file}, before its \`USER\` line (\`RUN npm install -g bun\`), and rebuild the image`;
  }
  return issueTracker.templateArgs.ISSUE_TRACKER_TOOLS.includes(
    "corepack enable",
  )
    ? ""
    : `. The image has no ${packageManager}: add \`RUN corepack enable\` to ${file}, before its \`USER\` line, and rebuild the image`;
};

/** Template step about `copyToWorktree` and the install hook. */
const copyToWorktreeStep = (
  packageManager: PackageManager,
  issueTracker: IssueTrackerEntry,
  sandboxProvider: SandboxProviderEntry,
): string =>
  `Templates use \`copyToWorktree: ["node_modules"]\` to copy your host node_modules into the sandbox for fast startup — the \`${installCommand(packageManager)}\` in the onSandboxReady hook is a safety net for platform-specific binaries${imagePackageManagerNote(packageManager, issueTracker, sandboxProvider)}`;

/** Template step for a planner whose `<plan>` schema needs Zod installed. */
const planSchemaStep = (packageManager: PackageManager): string =>
  `Install a schema validator for the planner's \`<plan>\` output — the template uses Zod (\`${addDependencyCommand(packageManager, "zod")}\`), but Valibot, ArkType, or any Standard Schema library works (https://standardschema.dev)`;

export const getNextStepsLines = (
  template: string,
  mainFilename: string,
  issueTracker: IssueTrackerEntry,
  agent: AgentEntry,
  packageManager: PackageManager,
  /** Template dependencies the host already has (declared, or installed by init). */
  installedDependencies: readonly string[],
  /** The chosen sandbox provider. Defaults to the first (Docker). */
  sandboxProvider: SandboxProviderEntry = SANDBOX_PROVIDER_REGISTRY[0],
  /** Whether the host has a package.json (so the scaffold has an install hook). */
  hasPackageJson = true,
): string[] => {
  const scriptStep = addScriptStep(mainFilename, hasPackageJson);
  const startStep = runStep(mainFilename, packageManager, hasPackageJson);
  // The custom issue tracker's steps win over template-specific steps
  // regardless of the chosen template.
  if (issueTracker.name === "custom") {
    return customTrackerNextSteps(agent, sandboxProvider);
  }
  if (template === "blank") {
    return blankTemplateNextSteps({
      mainFilename,
      notes: envNotes(issueTracker, agent, sandboxProvider),
      runSteps: [scriptStep, startStep].filter((text) => text !== undefined),
    });
  }
  const hasReviewer = template.includes("review");
  const needsPlanSchema =
    getTemplateDependencies(template).includes("zod") &&
    !installedDependencies.includes("zod");
  const laterSteps = [
    scriptStep,
    hasPackageJson &&
      copyToWorktreeStep(packageManager, issueTracker, sandboxProvider),
    needsPlanSchema && planSchemaStep(packageManager),
    "Read and customize the prompt files in .sandcastle/ — they shape what the agent does",
    hasReviewer &&
      "Customize .sandcastle/CODING_STANDARDS.md with your project's standards — the reviewer agent loads it during review",
    startStep,
  ].filter((text) => text !== false && text !== undefined);
  return [
    "Next steps:",
    "1. Set the required env vars in .sandcastle/.env (see .sandcastle/.env.example)",
    ...envNotes(issueTracker, agent, sandboxProvider),
    ...laterSteps.map((text, i) => `${i + 2}. ${text}`),
  ];
};

// ---------------------------------------------------------------------------
// Scaffolding helpers
// ---------------------------------------------------------------------------

const getTemplatesDir = (): string => {
  const thisFile = fileURLToPath(import.meta.url);
  return join(dirname(thisFile), "templates");
};

const getTemplateDir = (
  templateName: string,
): Effect.Effect<string, InitError> =>
  Effect.gen(function* () {
    const template = TEMPLATES.find((t) => t.name === templateName);
    if (!template) {
      const names = TEMPLATES.map((t) => t.name).join(", ");
      return yield* new InitError({
        message: `Unknown template: "${templateName}". Available: ${names}`,
      });
    }
    return join(getTemplatesDir(), templateName);
  });

const COMPILED_FILE_EXTENSIONS = [
  ".js",
  ".js.map",
  ".d.ts",
  ".d.ts.map",
  ".mjs",
  ".mjs.map",
  ".d.mts",
  ".d.mts.map",
];

const copyTemplateFiles = (
  templateDir: string,
  destDir: string,
  mainFilename: string,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const files = yield* fs
      .readDirectory(templateDir)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    yield* Effect.all(
      files
        .filter(
          (f) =>
            f !== "template.json" &&
            f !== ".env.example" &&
            !COMPILED_FILE_EXTENSIONS.some((ext) => f.endsWith(ext)),
        )
        .map((f) => {
          const destName = f === "main.mts" ? mainFilename : f;
          return fs
            .copyFile(join(templateDir, f), join(destDir, destName))
            .pipe(
              Effect.mapError((e) => new InitError({ message: e.message })),
            );
        }),
      { concurrency: "unbounded" },
    );
  });

/** What gets written into the scaffolded main file. */
interface MainFileChoices {
  /** The host repo, whose package.json decides the project's commands. */
  readonly repoDir: string;
  readonly configDir: string;
  readonly mainFilename: string;
  readonly agent: AgentEntry;
  readonly model: string;
  readonly sandboxProvider: SandboxProviderEntry;
  readonly issueTracker: IssueTrackerEntry;
  readonly imageName: string | undefined;
}

/**
 * Rewrites the scaffolded main file with `edit`, if the file exists. `edit`
 * returns the new content.
 */
const editMainFile = (
  choices: MainFileChoices,
  edit: (content: string) => Effect.Effect<string, InitError>,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const mainTsPath = join(choices.configDir, choices.mainFilename);

    const exists = yield* fs
      .exists(mainTsPath)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    if (!exists) {
      return;
    }

    const content = yield* fs
      .readFileString(mainTsPath)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));

    const updated = yield* edit(content);

    yield* fs
      .writeFileString(mainTsPath, updated)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
  });

/**
 * The issue tracker's `sandboxOptions` declaration for the chosen sandbox
 * provider, or undefined when the tracker needs none.
 */
const issueTrackerSandboxOptions = ({
  issueTracker,
  sandboxProvider,
}: MainFileChoices): string | undefined => {
  const sandboxOptions =
    sandboxProvider.image === undefined
      ? (issueTracker.nativeSandboxOptions ?? issueTracker.sandboxOptions)
      : issueTracker.sandboxOptions;
  return sandboxOptions === "" ? undefined : sandboxOptions;
};

/**
 * Every sandbox provider call in the main file, e.g. `docker()`,
 * `docker(sandboxOptions)` or `docker({ ...sandboxOptions, imageName: "x" })`.
 * The issue tracker's `sandboxOptions` (see `applyIssueTrackerSandboxOptions`)
 * and a custom image name (init --image-name) must both reach the provider:
 * without the image name the run starts the default-named image instead of
 * the one init built, and without the options a Beads sandbox has no .beads/.
 */
const sandboxProviderCall = (choices: MainFileChoices): string => {
  const { sandboxProvider, imageName } = choices;
  const hasSandboxOptions = issueTrackerSandboxOptions(choices) !== undefined;
  const provider = sandboxProvider.name;
  if (imageName === undefined || sandboxProvider.image === undefined) {
    return hasSandboxOptions ? `${provider}(sandboxOptions)` : `${provider}()`;
  }
  const imageNameProperty = `imageName: ${JSON.stringify(imageName)}`;
  return hasSandboxOptions
    ? `${provider}({ ...sandboxOptions, ${imageNameProperty} })`
    : `${provider}({ ${imageNameProperty} })`;
};

/** The main file's text with the chosen agent, model and sandbox provider. */
const rewriteMainContent = (
  original: string,
  choices: MainFileChoices,
): string => {
  const { agent, model, sandboxProvider } = choices;
  let content = original;
  // Templates use main.mts as the canonical filename in comments.
  // When the target is main.ts, rewrite those references.
  if (choices.mainFilename === "main.ts") {
    content = content.replaceAll("main.mts", "main.ts");
  }

  // Replace factory function name in imports (e.g. claudeCode → pi)
  // and all factory calls with the correct model.
  // Templates always use claudeCode as the placeholder factory.
  content = content.replaceAll(/\bclaudeCode\b/gu, agent.factoryImport);
  // Replace model strings in factory calls: factoryImport("any-model")
  const factoryCallRe = new RegExp(
    `${agent.factoryImport}\\(["']([^"']+)["']\\)`,
    "gu",
  );
  content = content.replaceAll(
    factoryCallRe,
    `${agent.factoryImport}("${model}")`,
  );

  // Replace the sandbox provider. Templates always use `docker` as the
  // placeholder, where the registry name doubles as both the factory function
  // name and the `/sandboxes/<name>` import subpath segment. A single
  // case-sensitive word-boundary replace therefore rewrites the named import,
  // the import subpath, and every factory call site — and is a no-op when
  // docker is selected.
  content = content.replaceAll(/\bdocker\b/gu, sandboxProvider.name);

  // Templates call the provider bare; write each call's options in one place.
  return content.replaceAll(
    new RegExp(`\\b${sandboxProvider.name}\\(\\)`, "gu"),
    sandboxProviderCall(choices),
  );
};

/**
 * Replace the agent factory and sandbox provider in a scaffolded main.ts.
 *
 * Templates use `claudeCode` as the default agent factory and `docker` as the
 * default sandbox provider. When a different agent, model, or sandbox provider
 * is selected, this function rewrites the imports and factory calls.
 */
const rewriteMainTs = (
  choices: MainFileChoices,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  editMainFile(choices, (content) =>
    Effect.succeed(rewriteMainContent(content, choices)),
  );

/**
 * Declare the issue tracker's `sandboxOptions` (if any) after the sandbox
 * provider import in a scaffolded main file. `rewriteMainTs` has already
 * passed them to every provider call (see `sandboxProviderCall`).
 */
const applyIssueTrackerSandboxOptions = (
  choices: MainFileChoices,
): Effect.Effect<void, InitError, FileSystem.FileSystem> => {
  const { issueTracker, sandboxProvider, mainFilename } = choices;
  const sandboxOptions = issueTrackerSandboxOptions(choices);
  if (sandboxOptions === undefined) {
    return Effect.void;
  }
  const provider = sandboxProvider.name;
  const importRe = new RegExp(
    `^import \\{ ${provider} \\} from "@ai-hero/sandcastle/sandboxes/${provider}";$`,
    "mu",
  );
  return editMainFile(choices, (content) =>
    importRe.test(content)
      ? Effect.succeed(
          content.replace(importRe, (line) => `${line}\n\n${sandboxOptions}`),
        )
      : Effect.fail(
          new InitError({
            message: `Cannot apply ${issueTracker.label} sandbox options: ${mainFilename} has no ${provider} import.`,
          }),
        ),
  );
};

/**
 * When the user opted out of the Sandcastle label, strip ` --label Sandcastle`
 * from all `.md` files in the scaffolded config directory so that `gh issue list`
 * commands work without a label filter.
 */
const rewritePromptFiles = (
  configDir: string,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const files = yield* fs
      .readDirectory(configDir)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    const mdFiles = files.filter((f) => f.endsWith(".md"));
    yield* Effect.all(
      mdFiles.map((f) =>
        Effect.gen(function* () {
          const filePath = join(configDir, f);
          const content = yield* fs
            .readFileString(filePath)
            .pipe(
              Effect.mapError((e) => new InitError({ message: e.message })),
            );
          const updated = content.replaceAll(" --label Sandcastle", "");
          if (updated !== content) {
            yield* fs
              .writeFileString(filePath, updated)
              .pipe(
                Effect.mapError((e) => new InitError({ message: e.message })),
              );
          }
        }),
      ),
      { concurrency: "unbounded" },
    );
  });

/** Text file extensions eligible for `{{KEY}}` template argument substitution. */
const TEXT_FILE_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".env",
  ".example",
  // Dockerfile / Containerfile have no extension — handled by name check below
]);

const isTextFile = (filename: string): boolean => {
  if (
    filename === "Dockerfile" ||
    filename === "Containerfile" ||
    filename === ".gitignore"
  ) {
    return true;
  }
  const dotIdx = filename.lastIndexOf(".");
  if (dotIdx === -1) {
    return false;
  }
  return TEXT_FILE_EXTENSIONS.has(filename.slice(dotIdx));
};

/**
 * Replace `{{KEY}}` template arguments from the issue tracker's
 * `templateArgs` map in all text files in the scaffolded config directory.
 */
const substituteTemplateArgs = (
  configDir: string,
  issueTracker: IssueTrackerEntry,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const files = yield* fs
      .readDirectory(configDir)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    const textFiles = files.filter((f) => isTextFile(f));
    yield* Effect.all(
      textFiles.map((f) =>
        Effect.gen(function* () {
          const filePath = join(configDir, f);
          let content = yield* fs
            .readFileString(filePath)
            .pipe(
              Effect.mapError((e) => new InitError({ message: e.message })),
            );
          const original = content;
          for (const [key, value] of Object.entries(
            issueTracker.templateArgs,
          )) {
            content = content.replaceAll(
              new RegExp(`\\{\\{${key}\\}\\}`, "gu"),
              value,
            );
          }
          if (content !== original) {
            yield* fs
              .writeFileString(filePath, content)
              .pipe(
                Effect.mapError((e) => new InitError({ message: e.message })),
              );
          }
        }),
      ),
      { concurrency: "unbounded" },
    );
  });

/** The prompt placeholder init fills with the project's check commands. */
const CHECK_COMMANDS = "{{CHECK_COMMANDS}}";

const HEADING_RE = /^#+\s/u;

/**
 * Remove `lines[index]`. Removing an ordered-list item renumbers the items
 * after it; removing a paragraph drops the blank line it leaves, and the
 * heading above it when that leaves the section empty.
 */
const removeLine = (lines: string[], index: number): void => {
  const item = /^(?<indent>\s*)\d+\.\s/u.exec(lines[index] ?? "");
  lines.splice(index, 1);
  if (item === null) {
    dropEmptiedParagraph(lines, index);
  } else {
    renumberItemsFrom(lines, index, item.groups?.["indent"] ?? "");
  }
};

/** Decrement the numbers of the list items at `indent` from `index` on. */
const renumberItemsFrom = (
  lines: string[],
  index: number,
  indent: string,
): void => {
  const sibling = new RegExp(`^${indent}(\\d+)(\\.\\s)`, "u");
  for (let i = index; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (sibling.test(line)) {
      lines[i] = line.replace(
        sibling,
        (_match, n: string, rest: string) => `${indent}${Number(n) - 1}${rest}`,
      );
    } else if (
      line.trim() !== "" &&
      line.length - line.trimStart().length <= indent.length
    ) {
      return;
    }
  }
};

/**
 * After a paragraph at `index` is removed: drop the blank line before it, and
 * the heading above when its section is now empty.
 */
const dropEmptiedParagraph = (lines: string[], index: number): void => {
  if (lines[index - 1]?.trim() !== "") {
    return;
  }
  lines.splice(index - 1, 1);
  const heading = index - 2;
  const rest = lines.slice(index).find((line) => line.trim() !== "");
  if (
    HEADING_RE.test(lines[heading] ?? "") &&
    (rest === undefined || HEADING_RE.test(rest))
  ) {
    lines.splice(heading, 2);
  }
};

/**
 * Fill a prompt's `{{CHECK_COMMANDS}}` with the project's checks, or, when it
 * has none, remove each line that holds the placeholder.
 */
const fillCheckCommands = (
  content: string,
  checks: readonly string[],
): string => {
  if (checks.length > 0) {
    return content.replaceAll(
      CHECK_COMMANDS,
      checks.map((command) => `\`${command}\``).join(" and "),
    );
  }
  const lines = content.split("\n");
  for (
    let index = lines.findIndex((line) => line.includes(CHECK_COMMANDS));
    index !== -1;
    index = lines.findIndex((line) => line.includes(CHECK_COMMANDS))
  ) {
    removeLine(lines, index);
  }
  return lines.join("\n");
};

/** The install hook as the templates write it, for a package.json project. */
const TEMPLATE_INSTALL_HOOK = '[{ command: "npm install" }]';

/**
 * Write the project's own commands into the scaffold: the main file's install
 * hook (emptied without a package.json) and the prompts' check commands.
 */
const applyProjectCommands = (
  choices: MainFileChoices,
): Effect.Effect<ProjectCommands, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { configDir } = choices;
    const commands = yield* detectProjectCommands(choices.repoDir);
    const hook =
      commands.install === undefined
        ? "[]"
        : `[{ command: "${commands.install}" }]`;
    yield* editMainFile(choices, (content) =>
      Effect.succeed(content.replaceAll(TEMPLATE_INSTALL_HOOK, hook)),
    );
    const files = yield* fs
      .readDirectory(configDir)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    yield* Effect.all(
      files
        .filter((f) => f.endsWith(".md"))
        .map((f) =>
          Effect.gen(function* () {
            const filePath = join(configDir, f);
            const content = yield* fs
              .readFileString(filePath)
              .pipe(
                Effect.mapError((e) => new InitError({ message: e.message })),
              );
            const updated = fillCheckCommands(content, commands.checks);
            if (updated !== content) {
              yield* fs
                .writeFileString(filePath, updated)
                .pipe(
                  Effect.mapError((e) => new InitError({ message: e.message })),
                );
            }
          }),
        ),
      { concurrency: "unbounded" },
    );
    return commands;
  });

/**
 * The prompt init prints last, for the user to paste into their own coding
 * agent so it fits the generic scaffold to their project.
 */
export const getCustomizePrompt = (
  mainFilename: string,
  sandboxProvider: SandboxProviderEntry,
): { readonly intro: string; readonly prompt: string } => {
  const containerfile = sandboxProvider.image?.containerfileName;
  const files = [
    mainFilename,
    "the prompt files (*.md)",
    ...(containerfile === undefined ? [] : [containerfile]),
  ];
  return {
    intro:
      "To fit these files to your project, paste this prompt into your coding agent:",
    prompt: [
      `Adapt the files \`sandcastle init\` generated in .sandcastle/ to this project: ${files.join(", ")}. Read them first, then:`,
      `- Install: the onSandboxReady hook in ${mainFilename} should install this project's dependencies with its own tooling, or nothing if it needs none.`,
      "- Verify: the prompts should have the agent run this project's real checks (typecheck, lint, tests) before it commits.",
      ...(containerfile === undefined
        ? []
        : [
            `- ${containerfile}: the image should have the runtime, version and tools this project needs, and keep the agent CLI install.`,
          ]),
      "- Hooks: add any other setup the sandbox needs before the agent starts, and set copyToWorktree to what's worth copying from the host, if anything.",
      "Keep everything else as it is.",
    ].join("\n"),
  };
};

/**
 * Build the `SETUP_ISSUE_TRACKER.md` prompt scaffolded for the `custom` issue
 * tracker. It addresses the user's coding agent and walks it through wiring up
 * the tracker by editing the scaffolded files in place. The build command is
 * provider-parameterized so it names the actual CLI namespace (docker/podman).
 */
/**
 * The `sandcastle <provider> build-image` command that builds the image the
 * scaffolded main file runs, including `--image-name` when one was chosen.
 */
export const buildImageShellCommand = (
  image: SandboxProviderImage,
  imageName?: string,
): string =>
  `sandcastle ${image.cliNamespace} build-image${
    imageName === undefined ? "" : ` --image-name ${imageName}`
  }`;

/** The setup doc's step for installing the tracker's CLI in the image. */
const imageToolsStep = (buildCommand: string | undefined): string =>
  buildCommand === undefined
    ? ""
    : `- **Dockerfile / Containerfile** — replace the line

  \`\`\`
  ${CUSTOM_TRACKER_TOOLS}
  \`\`\`

  with the install steps for your tracker's CLI (if it needs one).

`;

/** The setup doc's closing steps: build the image (if any), then verify. */
const verifySteps = (buildCommand: string | undefined): string =>
  buildCommand === undefined
    ? `## 4. Verify

Run your **list** command and confirm it returns the open tasks as JSON. If it errors, fix the command or the auth.
`
    : `## 4. Build the image

Once the files are wired up, build the sandbox image:

\`\`\`
${buildCommand}
\`\`\`

## 5. Verify

Run your **list** command inside the built image and confirm it returns the open tasks as JSON. If it errors, fix the command or the auth and rebuild.
`;

const buildSetupIssueTrackerDoc = (
  /** The build-image command, or undefined for a provider with no image. */
  buildCommand: string | undefined,
): string =>
  `# Set up your custom issue tracker

You are a coding agent. Finish wiring up the **custom issue tracker** for this Sandcastle project. It was scaffolded in a deliberately broken-until-configured state: until you complete the steps below, every Sandcastle run hard-fails with a pointer back to this file.

## Goal

Wire up the issue tracker so the scaffolded prompts can **list**, **view**, and **close** tasks. There is no runtime abstraction to implement — the tracker commands are baked into the scaffolded files, so you edit those files **in place**.

## 1. Interview the user

Ask the user:

- Which issue tracker do they use (e.g. Jira, Linear, a GitHub repo other than this one, an internal API)?
- How should the sandbox authenticate — a CLI that is already logged in, or an API token? If a token, what is the environment variable name?

## 2. Produce three commands

Work out, together with the user, the shell commands for:

- **list** — print all open tasks **as JSON** (match the shape the built-in trackers emit: an array of objects, each with at least an id/number, title, and body). This is what the agent reads at the start of every iteration.
- **view** \`<ID>\` — show a single task by id.
- **close** \`<ID>\` — close a single task by id.

## 3. Edit the scaffolded files in place

${imageToolsStep(buildCommand)}- **Prompt files (\`.sandcastle/*.md\`)** — replace the sentinel

  \`\`\`
  ${CUSTOM_LIST_TASKS_SENTINEL}
  \`\`\`

  with your **list** command. In the prompt file the sentinel sits inside a Sandcastle **shell expression** — a leading \`!\` followed by the command in backticks — whose output is injected into the prompt before each run. Keep that \`!\` and the surrounding backticks; replace only the command between them, and **remove the \`exit 1\`** (leaving it keeps every run hard-failing). Then replace the \`${CUSTOM_VIEW_TASK_MARKER}\` and \`${CUSTOM_CLOSE_TASK_MARKER}\` markers with your **view** and **close** commands.

- **\`.env.example\`** — replace the \`# TODO\` block with the real env var(s) your tracker needs, then tell the user to set them in \`.sandcastle/.env\`.

${verifySteps(buildCommand)}`;

// ---------------------------------------------------------------------------
// Main scaffold function
// ---------------------------------------------------------------------------

export interface ScaffoldOptions {
  agent: AgentEntry;
  model: string;
  templateName?: string;
  createLabel?: boolean;
  issueTracker?: IssueTrackerEntry;
  sandboxProvider?: SandboxProviderEntry;
  /**
   * Custom image name (`init --image-name`). When set, every sandbox factory
   * call in the main file passes it, alongside any issue tracker
   * `sandboxOptions`: `<provider>({ ...sandboxOptions, imageName })`.
   * Omit to keep the provider's default, repo-scoped image name.
   */
  imageName?: string;
}

export interface ScaffoldResult {
  mainFilename: string;
  /** The install and check commands written into the scaffold. */
  projectCommands: ProjectCommands;
}

/**
 * Detect whether the project's package.json has `"type": "module"`.
 * If so, we can use plain `.ts`; otherwise we use `.mts` to ensure ESM.
 */
const detectMainFilename = (
  repoDir: string,
): Effect.Effect<string, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const pkg = yield* readHostPackageJson(repoDir);
    return Option.getOrUndefined(pkg)?.["type"] === "module"
      ? "main.ts"
      : "main.mts";
  });

/**
 * Fails when `repoDir` already has a `.sandcastle/`. `init` runs it before
 * it prompts or changes anything (the GitHub label included).
 */
export const requireNoConfigDir = (
  repoDir: string,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs
      .exists(join(repoDir, ".sandcastle"))
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    if (exists) {
      return yield* new InitError({
        message:
          ".sandcastle/ directory already exists. Remove it first if you want to re-initialize.",
      });
    }
  });

/** Creates `.sandcastle/`, failing when it already exists. */
const createConfigDir = (
  repoDir: string,
  configDir: string,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* requireNoConfigDir(repoDir);
    yield* fs
      .makeDirectory(configDir, { recursive: false })
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
  });

/**
 * Writes the Dockerfile (for a provider with an image), `.gitignore` and
 * `.env.example`, and copies the template's files with only the install and
 * check commands the host's package.json backs.
 */
const writeScaffoldFiles = (
  choices: MainFileChoices,
  templateDir: string,
): Effect.Effect<ProjectCommands, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { configDir, agent, issueTracker } = choices;
    // Build .env.example from agent + issue tracker env blocks
    const envExampleParts = [agent.envExample];
    if (issueTracker.envExample) {
      envExampleParts.push(issueTracker.envExample);
    }
    const envExampleContent = `${envExampleParts.join("\n")}\n`;

    const { image } = choices.sandboxProvider;
    const nodeMajor = yield* detectNodeMajor(choices.repoDir);
    yield* Effect.all(
      [
        ...(image === undefined
          ? []
          : [
              fs
                .writeFileString(
                  join(configDir, image.containerfileName),
                  agent.dockerfileTemplate.replaceAll(
                    NODE_MAJOR,
                    String(nodeMajor),
                  ),
                )
                .pipe(
                  Effect.mapError((e) => new InitError({ message: e.message })),
                ),
            ]),
        fs
          .writeFileString(join(configDir, ".gitignore"), GITIGNORE)
          .pipe(Effect.mapError((e) => new InitError({ message: e.message }))),
        fs
          .writeFileString(join(configDir, ".env.example"), envExampleContent)
          .pipe(Effect.mapError((e) => new InitError({ message: e.message }))),
        copyTemplateFiles(templateDir, configDir, choices.mainFilename),
      ],
      { concurrency: "unbounded" },
    );
    return yield* applyProjectCommands(choices);
  });

/**
 * For the custom issue tracker, drop the setup prompt the user feeds to
 * their coding agent. Written after substituteTemplateArgs so it isn't
 * clobbered and references the resolved sentinel markers the agent finds
 * (not the {{KEY}} names, which are gone by now).
 */
const writeSetupIssueTrackerDoc = (
  choices: MainFileChoices,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { image } = choices.sandboxProvider;
    yield* fs
      .writeFileString(
        join(choices.configDir, SETUP_ISSUE_TRACKER_DOC),
        buildSetupIssueTrackerDoc(
          image === undefined
            ? undefined
            : buildImageShellCommand(image, choices.imageName),
        ),
      )
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
  });

export const scaffold = (
  repoDir: string,
  options: ScaffoldOptions,
): Effect.Effect<ScaffoldResult, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const {
      templateName = "blank",
      createLabel = true,
      issueTracker = ISSUE_TRACKER_REGISTRY[0], // default: github-issues
      sandboxProvider = SANDBOX_PROVIDER_REGISTRY[0], // default: docker
    } = options;
    const configDir = join(repoDir, ".sandcastle");
    // Reads package.json only, so it can run before the directory exists.
    const mainFilename = yield* detectMainFilename(repoDir);
    yield* createConfigDir(repoDir, configDir);

    const templateDir = yield* getTemplateDir(templateName);
    const choices: MainFileChoices = {
      repoDir,
      configDir,
      mainFilename,
      agent: options.agent,
      model: options.model,
      sandboxProvider,
      issueTracker,
      imageName: options.imageName,
    };

    const projectCommands = yield* writeScaffoldFiles(choices, templateDir);

    // Rewrite main file with the selected agent factory, model, and sandbox provider
    yield* rewriteMainTs(choices);

    // Pass the issue tracker's sandbox options to every sandbox provider call
    yield* applyIssueTrackerSandboxOptions(choices);

    // Replace issue tracker template arguments in all text files (must run before label stripping)
    yield* substituteTemplateArgs(configDir, issueTracker);

    // Strip --label Sandcastle from prompt files when the user declined label creation
    if (!createLabel) {
      yield* rewritePromptFiles(configDir);
    }

    if (issueTracker.name === "custom") {
      yield* writeSetupIssueTrackerDoc(choices);
    }

    return { mainFilename, projectCommands };
  });
