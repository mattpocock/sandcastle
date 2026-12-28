import { once } from "node:events";
import { serve } from "@hono/node-server";
import { createApp } from "../src/index.js";
import type { FinishedEvent } from "../src/webhook.js";
import { MAX_EVENT_BYTES } from "../src/webhook.js";

// The app side of the tests: the real app on a local port, with Inngest's
// `send` swapped for a mailbox.

export const WEBHOOK_SECRET = "test-app-secret";

/** The app on a local port, and the finished events its webhook route sent. */
export const startApp = async () => {
  const sent: FinishedEvent[] = [];
  const arrivals = new EventTarget();
  const app = createApp({
    functions: [],
    webhookSecret: WEBHOOK_SECRET,
    send: async (event) => {
      sent.push(event);
      arrivals.dispatchEvent(new Event("sent"));
    },
    maxEventBytes: MAX_EVENT_BYTES,
  });
  const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the app has no port");
  }
  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    /** The first finished event the route sent, once it has. */
    finished: async (): Promise<FinishedEvent> => {
      if (sent[0] === undefined) {
        await once(arrivals, "sent");
      }
      const [event] = sent;
      if (event === undefined) {
        throw new Error("no event");
      }
      return event;
    },
    close: async () => {
      server.close();
      await once(server, "close");
    },
  };
};

export type App = Awaited<ReturnType<typeof startApp>>;
