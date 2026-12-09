/**
 * The Sandcastle bridge: a Worker that lets the `cloudflare()` sandbox
 * provider in `@ai-hero/sandcastle` create and drive Cloudflare Sandboxes
 * over HTTP. Deploy it once to your account with `wrangler deploy`.
 *
 * Every route but `GET /health` needs `Authorization: Bearer
 * <SANDCASTLE_BRIDGE_TOKEN>`. Each sandbox is a Durable Object named by its
 * id, which owns one Container.
 */

import { isAuthorized } from "./auth";
import { BRIDGE_PROTOCOL, fail, json } from "./http";
import { parseRoute } from "./route";
import type { Env } from "./sandbox";

export { SandcastleSandbox } from "./sandbox";

const handler: ExportedHandler<Env> = {
  fetch: async (request, env) => {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return json({
        ok: true,
        bridge: "sandcastle",
        protocol: BRIDGE_PROTOCOL,
      });
    }
    if (!(await isAuthorized(request, env.SANDCASTLE_BRIDGE_TOKEN))) {
      return fail(401, "missing or wrong bearer token");
    }
    const route = parseRoute(url);
    if (route === undefined) return fail(404, "not found");
    return env.SANDBOX.getByName(route.id).fetch(request);
  },
};

export default handler;
