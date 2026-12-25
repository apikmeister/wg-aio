import { eq } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { demoState } from "./db/schema/index.js";

// now() is for business rules. realNow() is for sessions, OTPs, rate limits and audit real_at.
// inside a transaction pass it as via: reading through the pool there can starve it
export type Clock = { now(via?: Pick<Db, "select">): Promise<Date>; realNow(): Date };

export function createClock(opts: { db: Db; demoMode: boolean; realNow?: () => Date }): Clock {
  const realNow = opts.realNow ?? (() => new Date());
  return {
    realNow,
    async now(via = opts.db) {
      const real = realNow();
      if (!opts.demoMode) return real;
      const [row] = await via.select({ offset: demoState.clockOffsetMs }).from(demoState).where(eq(demoState.id, 1));
      return new Date(real.getTime() + (row?.offset ?? 0));
    },
  };
}

// a real-time stamp moved onto the Demo Clock, so it reads right next to business times; whole seconds, so it doesn't jitter
export async function onDemoClock(clock: Clock): Promise<(real: Date) => Date> {
  const real = clock.realNow();
  const offset = Math.round(((await clock.now()).getTime() - real.getTime()) / 1000) * 1000;
  return (at) => new Date(at.getTime() + offset);
}
