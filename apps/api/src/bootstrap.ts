import { Pool } from "pg";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDueRunner } from "./due/runner.js";
import { createKeyRejections } from "./http/key-rejections.js";
import type { DueJob } from "./due/runner.js";

// hold release, reminders and expiry get added here by their tickets
const dueJobs: DueJob[] = [];

export function appFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const config = loadConfig(env);
  const pool = new Pool({ connectionString: config.databaseUrl });
  return createApp(config, { runDue: createDueRunner(pool, dueJobs), keyRejections: createKeyRejections() });
}
