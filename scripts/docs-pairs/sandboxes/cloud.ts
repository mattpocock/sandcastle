// The isolated sandbox providers, each on a cloud service, in the toc's
// order. ./index.ts puts them after the local ones.

import { cloudflare } from "./cloudflare.ts";
import { daytona } from "./daytona.ts";
import { e2b } from "./e2b.ts";
import { modal } from "./modal.ts";
import { sprites } from "./sprites.ts";
import { vercel } from "./vercel.ts";

export const cloudSandboxes = [
  e2b,
  modal,
  sprites,
  vercel,
  daytona,
  cloudflare,
];
