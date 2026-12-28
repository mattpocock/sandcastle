import { Inngest } from "inngest";

/**
 * The Inngest client. It reads `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY`
 * from the environment, and runs against the local dev server when
 * `INNGEST_DEV=1`.
 */
export const inngest = new Inngest({
  id: "sandcastle",
  // Steps run back to back in one request until this much time has passed.
  // Keep it under the function's maxDuration in vercel.json (300 s).
  checkpointing: { maxRuntime: "240s" },
});
