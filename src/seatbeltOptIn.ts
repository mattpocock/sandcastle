/**
 * The rules `seatbelt()`'s options add to its profile (src/seatbeltProfile.ts).
 * All go before the profile's container-engine, XPC and git-control-file
 * denies, so those stay final.
 */

import { machServiceRules } from "./seatbeltMachServices.js";
import type { SeatbeltMachServices } from "./seatbeltMachServices.js";

/** `network: "none"`: after BASE's `(allow network*)`, so these win. */
const NO_IP = [
  '; network "none": no IP traffic, the host loopback included.',
  '(deny network-outbound (remote ip "*:*"))',
  '(deny network-inbound (local ip "*:*"))',
  '(deny network-bind (local ip "*:*"))',
];

/**
 * `fsevents: true`: folder watching. FSEvents reports changes anywhere under
 * a watched dir, readable or not.
 */
const FSEVENTS = [
  "; fsevents: folder watching, which shows names outside the readable paths.",
  '(allow mach-lookup (global-name "com.apple.FSEvents"))',
];

/** The rules for `network`, `machServices` and `fsevents`; nothing for the defaults. */
export const optInRules = (input: {
  readonly network?: "host" | "none";
  readonly machServices?: SeatbeltMachServices;
  readonly fsevents?: boolean;
}): string[] => [
  ...(input.network === "none" ? NO_IP : []),
  ...machServiceRules(input.machServices),
  ...(input.fsevents === true ? FSEVENTS : []),
];
