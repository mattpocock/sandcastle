/**
 * The bridge URL and token for `cloudflare()` (`./cloudflare.ts`): its `url`
 * and `token` options, then the `CLOUDFLARE_SANDBOX_URL` and
 * `CLOUDFLARE_SANDBOX_TOKEN` env vars.
 */

import { Config, Effect } from "effect";
import type { Bridge } from "./cloudflareHttp.js";
import { SANDBOX_PROVIDER_HOST_ENV } from "./hostEnv.js";

const [URL_VAR, TOKEN_VAR] = SANDBOX_PROVIDER_HOST_ENV.cloudflare;

/** Both env vars, "" when unset. */
const fromEnv = Effect.all([
  Config.string(URL_VAR).pipe(Config.withDefault("")),
  Config.string(TOKEN_VAR).pipe(Config.withDefault("")),
]);

/** An option, or the fallback when the option is missing or empty. */
const setOr = (option: string | undefined, fallback: string): string =>
  option === undefined || option === "" ? fallback : option;

/** The bridge: each option, else its env var. Throws when either is empty. */
export const resolveBridge = async (options: {
  readonly url?: string;
  readonly token?: string;
}): Promise<Bridge> => {
  const [envUrl, envToken] = await Effect.runPromise(fromEnv);
  const url = setOr(options.url, envUrl);
  const token = setOr(options.token, envToken);
  if (url === "") {
    throw new Error(
      `cloudflare(): no bridge URL. Set ${URL_VAR}, or pass the url option.`,
    );
  }
  if (token === "") {
    throw new Error(
      `cloudflare(): no bridge token. Set ${TOKEN_VAR}, or pass the token option.`,
    );
  }
  return { url, token };
};
