import type { SandboxData } from "../../docs-pairs-core.ts";

export const noSandbox: SandboxData = {
  id: "no-sandbox",
  name: "No sandbox",
  phrase: "without a sandbox",
  factory: "noSandbox",
  cliFrom: "host",
  init: false,
  leavesHostUnguarded: true,
};
