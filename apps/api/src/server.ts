import { serve } from "@hono/node-server";
import { appFromEnv } from "./bootstrap.js";

const app = appFromEnv();
const port = Number(process.env.PORT ?? 4000);
serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? "127.0.0.1" }, (info) => {
  console.log(`apps/api listening on ${info.address}:${info.port}`);
});
