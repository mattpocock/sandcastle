// Every sandbox provider with a Guide, in the toc's order. One data file
// each; see ../../docs-pairs-core.ts.

import { bwrap } from "./bwrap.ts";
import { cloudSandboxes } from "./cloud.ts";
import { docker } from "./docker.ts";
import { noSandbox } from "./no-sandbox.ts";
import { podman } from "./podman.ts";
import { seatbelt } from "./seatbelt.ts";

export const sandboxes = [
  docker,
  podman,
  bwrap,
  seatbelt,
  noSandbox,
  ...cloudSandboxes,
];
