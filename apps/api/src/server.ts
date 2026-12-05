// Long-running Node server entry. A serverless entry is added in ticket 02.
import { serve } from "@hono/node-server";
import { app } from "./app.js";

const port = Number(process.env.PORT ?? 4000);
serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? "127.0.0.1" }, (info) => {
  console.log(`apps/api listening on ${info.address}:${info.port}`);
});
