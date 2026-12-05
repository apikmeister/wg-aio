import { eq } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { demoState } from "./db/schema.js";

// Business rules ask this for "now". Sessions, OTPs and rate limits use real time instead.
export type Clock = { now(): Promise<Date> };

export const realNow = () => new Date();

export function createClock(opts: { db: Db; demoMode: boolean; realNow?: () => Date }): Clock {
  const real = opts.realNow ?? realNow;
  return {
    async now() {
      const now = real();
      if (!opts.demoMode) return now;
      const [row] = await opts.db
        .select({ offset: demoState.clockOffsetMs })
        .from(demoState)
        .where(eq(demoState.id, 1));
      return new Date(now.getTime() + (row?.offset ?? 0));
    },
  };
}
