/**
 * The Sprites API token for `sprites()` (`./sprites.ts`): its `token` option,
 * then the `SPRITES_TOKEN` and `SPRITE_TOKEN` env vars.
 */

import { Config, Effect } from "effect";
import { SANDBOX_PROVIDER_HOST_ENV } from "./hostEnv.js";

/** An option or env var counts as unset when it is missing or empty. */
const setOrUndefined = (value: string | undefined): string | undefined =>
  value === "" ? undefined : value;

/** `SPRITES_TOKEN` then `SPRITE_TOKEN` from the environment, "" when unset. */
const envTokens = Effect.all(
  SANDBOX_PROVIDER_HOST_ENV.sprites.map((name) =>
    Config.string(name).pipe(Config.withDefault("")),
  ),
);

/** The token: the option, then `SPRITES_TOKEN`, then `SPRITE_TOKEN`. */
export const resolveSpritesToken = async (
  option: string | undefined,
): Promise<string> => {
  const [plural, singular] = await Effect.runPromise(envTokens);
  const token =
    setOrUndefined(option) ??
    setOrUndefined(plural) ??
    setOrUndefined(singular);
  if (token === undefined) {
    throw new Error(
      "sprites(): no Sprites token. Set SPRITES_TOKEN (or SPRITE_TOKEN), or pass the token option.",
    );
  }
  return token;
};
