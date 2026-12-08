import { Pool } from "pg";
import type { Deps } from "../src/app.js";
import { createAuditWriter } from "../src/audit.js";
import { createClock } from "../src/clock.js";
import type { Config } from "../src/config.js";
import { createDb } from "../src/db/client.js";
import { createKeyRejections } from "../src/http/key-rejections.js";
import { createOutbox } from "../src/messages/outbox.js";
import { createS3Storage } from "../src/uploads/storage.js";

export const KEY = "current-key-current-key-current-key-curren";
export const NEXT_KEY = "next-key-next-key-next-key-next-key-next-k";
export const SCHEDULER_KEY = "scheduler-key-scheduler-key-scheduler-key";

export const config: Config = {
  apiKey: { current: KEY, next: NEXT_KEY },
  schedulerKey: { current: SCHEDULER_KEY },
  origins: { root: "https://wg.test", club: "https://club.wg.test", admin: "https://admin.wg.test" },
  demoMode: false,
  databaseUrl: "postgres://unused",
  ipHashSalt: "test-salt-test-salt-test-salt-te",
  authSecret: "test-auth-secret-test-auth-secret",
  webUrl: "http://web.test",
  cacheRefreshKey: "cache-key-cache-key-cache-key-cache-key",
  s3: {
    endpoint: "http://127.0.0.1:1",
    region: "us-east-1",
    bucket: "unused",
    accessKeyId: "unused",
    secretAccessKey: "unused",
    forcePathStyle: true,
  },
};

export const headers = (site: string, extra: Record<string, string> = {}) => ({
  "x-wg-key": KEY,
  "x-wg-site": site,
  "x-wg-client-ip": "203.0.113.7",
  ...extra,
});

// no database or bucket behind these: tests that need one build their own
const db = createDb(new Pool({ connectionString: "postgres://unused@127.0.0.1:1/none" }));
const clock = createClock({ db, demoMode: false });

export const deps: Deps = {
  runDue: async () => "done",
  keyRejections: createKeyRejections(() => {}),
  db,
  clock,
  audit: createAuditWriter({ db, clock, ipSalt: config.ipHashSalt }),
  outbox: createOutbox({ db, clock }),
  cache: { refreshAll: async () => {}, refresh: async () => {} },
  storage: createS3Storage(config.s3),
};
