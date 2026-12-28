import { createHmac } from "node:crypto";

/**
 * The finish-report secret for one run: an HMAC of the run's id under the
 * app's secret, in Standard Webhooks form. The start step and the webhook
 * route both derive it, so there's nothing to store.
 */
export const runSecret = (appSecret: string, runId: string): string =>
  `whsec_${createHmac("sha256", appSecret).update(runId).digest("base64")}`;
