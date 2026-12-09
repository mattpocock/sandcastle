/**
 * The Cloudflare account, as `reap` sees it (see remoteAccounts.ts). The
 * account's REST API names every sandbox the bridge's Durable Objects have
 * had; its instance listing lags, so each one's liveness comes from the
 * bridge, which also destroys it. Keys are never printed.
 */
import { missingKeys, SANDBOX_NEEDS } from "./lib.ts";
import type { RemoteAccount } from "./reap.ts";

const env = (name: string): string => process.env[name] ?? "";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4/accounts";
const CLOUDFLARE_PREFIX = "sandcastle-";

const cloudflareApi = async (path: string): Promise<unknown> => {
  const response = await fetch(
    `${CLOUDFLARE_API}/${env("CLOUDFLARE_ACCOUNT_ID")}/containers${path}`,
    { headers: { authorization: `Bearer ${env("CLOUDFLARE_API_TOKEN")}` } },
  );
  if (!response.ok) {
    throw new Error(`GET ${response.status} ${response.statusText}`);
  }
  const body: unknown = await response.json();
  return isRecord(body) ? body.result : undefined;
};

const bridgeFetch = async (id: string, method: string): Promise<unknown> => {
  const response = await fetch(
    `${env("CLOUDFLARE_SANDBOX_URL").replace(/\/+$/u, "")}/v1/sandboxes/${encodeURIComponent(id)}`,
    {
      method,
      headers: { authorization: `Bearer ${env("CLOUDFLARE_SANDBOX_TOKEN")}` },
    },
  );
  if (!response.ok) {
    throw new Error(`${method} ${response.status} ${response.statusText}`);
  }
  return response.status === 204 ? undefined : response.json();
};

/** Every sandbox name the bridge's Durable Objects have had. The account's
 *  instance listing lags, so each one's liveness comes from the bridge. */
const cloudflareNames = async (): Promise<string[]> => {
  const apps = await cloudflareApi("/applications");
  const list: readonly unknown[] = Array.isArray(apps) ? apps : [];
  const app = list.find(
    (item) =>
      isRecord(item) &&
      typeof item.name === "string" &&
      item.name.startsWith("sandcastle-bridge"),
  );
  if (!isRecord(app) || typeof app.id !== "string") {
    return [];
  }
  const result = await cloudflareApi(
    `/dash/applications/${encodeURIComponent(app.id)}/instances`,
  );
  const objects =
    isRecord(result) && Array.isArray(result.durable_objects)
      ? result.durable_objects
      : [];
  return objects.flatMap((item) =>
    isRecord(item) && typeof item.name === "string" ? [item.name] : [],
  );
};

export const cloudflareAccount: RemoteAccount = {
  provider: "cloudflare",
  // The bridge's URL and token, and the account's, to list its sandboxes.
  missing: () =>
    missingKeys([
      ...SANDBOX_NEEDS.cloudflare.keys,
      ["CLOUDFLARE_API_TOKEN"],
      ["CLOUDFLARE_ACCOUNT_ID"],
    ]),
  list: async () => {
    const names = await cloudflareNames();
    const statuses = await Promise.all(
      names.map(async (name) => ({
        name,
        status: await bridgeFetch(name, "GET"),
      })),
    );
    return statuses
      .filter(({ status }) => isRecord(status) && status.running === true)
      .map(({ name }) => ({
        id: name,
        state: "running",
        ours: name.startsWith(CLOUDFLARE_PREFIX),
      }));
  },
  remove: async (id) => {
    await bridgeFetch(id, "DELETE");
  },
};
