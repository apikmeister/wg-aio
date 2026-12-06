import { and, eq, lte } from "drizzle-orm";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { quotation } from "../db/schema/index.js";
import type { DueJob } from "../due/runner.js";

export function quotationExpiry(deps: { db: Db; clock: Clock }): DueJob {
  const { db, clock } = deps;
  return {
    name: "quotation expiry",
    async run() {
      const now = await clock.now();
      await db
        .update(quotation)
        .set({ status: "expired" })
        .where(and(eq(quotation.status, "issued"), lte(quotation.expiresAt, now)));
    },
  };
}
