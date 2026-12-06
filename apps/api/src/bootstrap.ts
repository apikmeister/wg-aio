import { Pool } from "pg";
import { createApp } from "./app.js";
import { createAuditWriter } from "./audit.js";
import { holdRelease } from "./bookings/holds.js";
import { createCacheRefresher } from "./cache.js";
import { createClock } from "./clock.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { createDueRunner } from "./due/runner.js";
import { createKeyRejections } from "./http/key-rejections.js";
import { createOutbox } from "./messages/outbox.js";
import { quarantineCleanup } from "./uploads/cleanup.js";
import { createS3Storage } from "./uploads/storage.js";

export function appFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const config = loadConfig(env);
  const pool = new Pool({ connectionString: config.databaseUrl });
  const db = createDb(pool);
  const clock = createClock({ db, demoMode: config.demoMode });
  const storage = createS3Storage(config.s3);
  const audit = createAuditWriter({ db, clock, ipSalt: config.ipHashSalt });
  return createApp(config, {
    runDue: createDueRunner(pool, [holdRelease({ db, clock, audit }), quarantineCleanup({ db, clock, storage })]),
    keyRejections: createKeyRejections(),
    db,
    clock,
    audit,
    outbox: createOutbox({ db, clock }),
    cache: createCacheRefresher({ webUrl: config.webUrl, key: config.cacheRefreshKey }),
    storage,
  });
}
