#!/usr/bin/env node
import { NodeContext, NodeRuntime } from "@effect/platform-node";
import { Effect } from "effect";
import { cli } from "./cli.js";
import { status } from "./cliTerminal.js";
import { setupTerminalCleanup } from "./terminalCleanup.js";

// Restore terminal state on any exit.
// @clack/prompts' spinner sets stdin to raw mode and hides the cursor. If the
// process exits before clack's own cleanup runs, the terminal is left broken.
// This exit hook fixes that.
setupTerminalCleanup();

NodeRuntime.runMain(
  cli(process.argv).pipe(
    Effect.catchTag("InitError", (error) =>
      status(error.message, "error").pipe(
        Effect.andThen(Effect.sync(() => process.exit(1))),
      ),
    ),
    Effect.provide(NodeContext.layer),
  ),
);
