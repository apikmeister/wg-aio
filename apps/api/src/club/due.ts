import type { AuditWriter } from "../audit.js";
import type { InTx } from "../bookings/no-shows.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import type { DueJob } from "../due/runner.js";
import type { Outbox } from "../messages/outbox.js";
import { expireLots, remindExpiring, releasePending } from "./lots-due.js";
import { careReminders, expireVouchers, voucherReminders } from "./reminders-due.js";
import { checkTiers } from "./tier-check.js";

// inTx is left out by the scheduler, which gives each piece of work its own transaction
export type ClubDueDeps = { db: Db; clock: Clock; audit: AuditWriter; outbox: Outbox; inTx?: InTx };

// every WG Club job that runs off the Demo Clock, in the order one run needs them
export function clubDueJobs(deps: ClubDueDeps): DueJob[] {
  const { db, audit, outbox } = deps;
  const inTx: InTx = deps.inTx ?? ((work) => db.transaction(work));
  const job = (name: string, run: (now: Date) => Promise<void>): DueJob => ({
    name,
    run: async () => run(await deps.clock.now()),
  });
  return [
    job("pending points", (now) => releasePending(inTx, db, audit, now)),
    job("points expiry", (now) => expireLots(inTx, db, audit, now)),
    job("points expiry reminders", (now) => remindExpiring(inTx, db, outbox, now)),
    job("voucher expiry", (now) => expireVouchers(inTx, audit, now)),
    job("voucher reminders", (now) => voucherReminders(inTx, db, outbox, now)),
    job("care reminders", (now) => careReminders(inTx, db, outbox, now)),
    job("tier check", (now) => checkTiers(inTx, db, { audit, outbox }, now)),
  ];
}
