import { Pool } from "pg";
import { createApp } from "./app.js";
import type { Deps } from "./app.js";
import { createAuditWriter } from "./audit.js";
import { holdRelease } from "./bookings/holds.js";
import { noShowSweep } from "./bookings/no-shows.js";
import { createCacheRefresher } from "./cache.js";
import { createClock } from "./clock.js";
import { clubDueJobs } from "./club/due.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { createDueRunner } from "./due/runner.js";
import { createKeyRejections } from "./http/key-rejections.js";
import { checkoutExpiry } from "./jobs/checkout.js";
import { createOutbox } from "./messages/outbox.js";
import { quotationExpiry } from "./quotations/expiry.js";
import { rollUpFinishedDays } from "./reports/rollups.js";
import { quarantineCleanup } from "./uploads/cleanup.js";
import { createS3Storage } from "./uploads/storage.js";
import type { DueJob } from "./due/runner.js";

export const dueJobs = (
  deps: Pick<Deps, "db" | "clock" | "storage" | "audit" | "outbox">,
  extra: DueJob[] = [],
): DueJob[] => [
  holdRelease(deps),
  checkoutExpiry(deps),
  noShowSweep(deps),
  ...clubDueJobs(deps),
  quarantineCleanup(deps),
  quotationExpiry(deps),
  ...extra,
  // last, so a day is only closed once the other jobs have written into it
  rollUpFinishedDays(deps),
];

export function appFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const config = loadConfig(env);
  // a request waiting this long for a connection fails instead of hanging
  const pool = new Pool({ connectionString: config.databaseUrl, connectionTimeoutMillis: 10_000 });
  const db = createDb(pool);
  const clock = createClock({ db, demoMode: config.demoMode });
  const storage = createS3Storage(config.s3);
  const audit = createAuditWriter({ db, clock, ipSalt: config.ipHashSalt });
  const outbox = createOutbox({ db, clock });
  return createApp(config, {
    runDue: createDueRunner(pool, dueJobs({ db, clock, storage, audit, outbox })),
    keyRejections: createKeyRejections(),
    db,
    clock,
    audit,
    outbox,
    cache: createCacheRefresher({ webUrl: config.webUrl, key: config.cacheRefreshKey }),
    storage,
  });
}
