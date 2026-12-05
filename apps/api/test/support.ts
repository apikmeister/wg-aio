import type { Deps } from "../src/app.js";
import type { Config } from "../src/config.js";
import { createKeyRejections } from "../src/http/key-rejections.js";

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
};

export const headers = (site: string, extra: Record<string, string> = {}) => ({
  "x-wg-key": KEY,
  "x-wg-site": site,
  "x-wg-client-ip": "203.0.113.7",
  ...extra,
});

export const deps: Deps = { runDue: async () => "done", keyRejections: createKeyRejections(() => {}) };
