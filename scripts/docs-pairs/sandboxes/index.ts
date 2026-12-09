// Every sandbox provider with a Guide, in the toc's order. One data file
// each; see ../../docs-pairs-core.ts.

import { bwrap } from "./bwrap.ts";
import { daytona } from "./daytona.ts";
import { docker } from "./docker.ts";
import { e2b } from "./e2b.ts";
import { modal } from "./modal.ts";
import { noSandbox } from "./no-sandbox.ts";
import { podman } from "./podman.ts";
import { seatbelt } from "./seatbelt.ts";
import { sprites } from "./sprites.ts";
import { vercel } from "./vercel.ts";

export const sandboxes = [
  docker,
  podman,
  bwrap,
  seatbelt,
  noSandbox,
  e2b,
  modal,
  sprites,
  vercel,
  daytona,
];
