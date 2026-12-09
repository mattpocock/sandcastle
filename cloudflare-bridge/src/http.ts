/**
 * Small HTTP helpers shared by the bridge's Worker and Durable Object.
 */

/** The bridge protocol version. The `cloudflare()` provider refuses another. */
export const BRIDGE_PROTOCOL = 1;

/** A sandbox id: the Durable Object's name. */
const SANDBOX_ID = /^[\w-]{1,64}$/u;

/** A JSON response. */
export const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status });

/** A JSON error response, `{ error }`. */
export const fail = (status: number, error: string): Response =>
  json({ error }, status);

/** Whether `id` is a valid sandbox id. */
export const isSandboxId = (id: string): boolean => SANDBOX_ID.test(id);

/** The message of a thrown value. */
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Read a JSON object body, or `{}` when the body is empty. */
export const readJson = async (
  request: Request,
): Promise<Record<string, unknown>> => {
  const text = await request.text();
  if (text === "") return {};
  const parsed: unknown = JSON.parse(text);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("the request body must be a JSON object");
  }
  return Object.fromEntries(Object.entries(parsed));
};

/** A string field of a JSON body, or `undefined` when it is absent. */
export const stringField = (
  body: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new TypeError(`${key} must be a string`);
  return value;
};

/** A string-to-string record field of a JSON body, `{}` when absent. */
export const recordField = (
  body: Record<string, unknown>,
  key: string,
): Record<string, string> => {
  const value = body[key];
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${key} must be an object of strings`);
  }
  const entries = Object.entries(value);
  if (entries.some(([, v]) => typeof v !== "string")) {
    throw new TypeError(`${key} must be an object of strings`);
  }
  return Object.fromEntries(entries.map(([k, v]) => [k, String(v)]));
};

/** A positive integer field of a JSON body, or `undefined` when absent. */
export const integerField = (
  body: Record<string, unknown>,
  key: string,
): number | undefined => {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new TypeError(`${key} must be a positive integer`);
  }
  return value;
};
