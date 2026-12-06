import { and, eq, lt } from "drizzle-orm";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { upload } from "../db/schema/index.js";
import type { DueJob } from "../due/runner.js";
import { DAY } from "../time.js";
import { QUARANTINE } from "./storage.js";
import type { Storage } from "./storage.js";

// real time, like the bucket's own timestamps
export function quarantineCleanup(deps: { db: Db; clock: Clock; storage: Storage }): DueJob {
  return {
    name: "quarantine cleanup",
    async run() {
      const cutoff = new Date(deps.clock.realNow().getTime() - DAY);
      for (const key of await deps.storage.keysOlderThan(QUARANTINE, cutoff)) await deps.storage.remove(key);
      await deps.db
        .update(upload)
        .set({ status: "rejected" })
        .where(and(eq(upload.status, "issued"), lt(upload.expiresAt, cutoff)));
    },
  };
}
