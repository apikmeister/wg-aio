import { Pool } from "pg";
import { createApp } from "./app.js";
import { createAuditWriter } from "./audit.js";
import { createCacheRefresher } from "./cache.js";
import { createClock } from "./clock.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { createDueRunner } from "./due/runner.js";
import { createKeyRejections } from "./http/key-rejections.js";
import { createOutbox } from "./messages/outbox.js";
import { quarantineCleanup } from "./uploads/cleanup.js";
import { createS3Storage } from "./uploads/storage.js";
import type { DueJob } from "./due/runner.js";

// hold release, reminders and expiry get added here by their tickets
const dueJobs: DueJob[] = [];

export function appFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const config = loadConfig(env);
  const pool = new Pool({ connectionString: config.databaseUrl });
  const db = createDb(pool);
  const clock = createClock({ db, demoMode: config.demoMode });
  const storage = createS3Storage(config.s3);
  return createApp(config, {
    runDue: createDueRunner(pool, [...dueJobs, quarantineCleanup({ db, clock, storage })]),
    keyRejections: createKeyRejections(),
    db,
    clock,
    audit: createAuditWriter({ db, clock, ipSalt: config.ipHashSalt }),
    outbox: createOutbox({ db, clock }),
    cache: createCacheRefresher({ webUrl: config.webUrl, key: config.cacheRefreshKey }),
    storage,
  });
}
