/**
 * Bearer-token auth for the bridge: every route but `/health` needs
 * `Authorization: Bearer <SANDCASTLE_BRIDGE_TOKEN>`.
 */

const encoder = new TextEncoder();

/** SHA-256 of a string, so two tokens compare at the same length. */
const digest = async (value: string): Promise<ArrayBuffer> =>
  crypto.subtle.digest("SHA-256", encoder.encode(value));

/** Whether the request carries the bridge token, compared in constant time. */
export const isAuthorized = async (
  request: Request,
  token: string | undefined,
): Promise<boolean> => {
  if (token === undefined || token === "") return false;
  const header = request.headers.get("Authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  const [expected, actual] = await Promise.all([digest(token), digest(given)]);
  return crypto.subtle.timingSafeEqual(expected, actual);
};
