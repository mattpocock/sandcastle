import { serve } from "@hono/node-server";
import app from "./index.js";

// Local development: the app on http://localhost:3000, for the Inngest dev
// server to call. Vercel serves src/index.ts itself, so this isn't deployed.
const port = Number(process.env["PORT"] ?? "3000");
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Listening on http://localhost:${String(info.port)}`);
});
