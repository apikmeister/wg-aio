import type { AuditWriter } from "../audit.js";
import type { InTx } from "../bookings/no-shows.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import type { DueJob } from "../due/runner.js";
import type { Outbox } from "../messages/outbox.js";
import { expireLots, remindExpiring, unlockPending } from "./lots-due.js";
import { careReminders, voucherReminders } from "./reminders-due.js";
import { checkTiers } from "./tier-check.js";

export type ClubDueDeps = { db: Db; clock: Clock; audit: AuditWriter; outbox: Outbox };

// every WG Club job that runs off the Demo Clock, in the order one run needs them
export const CLUB_DUE: [string, (inTx: InTx, d: ClubDueDeps, now: Date) => Promise<void>][] = [
  ["points unlock", (inTx, d, now) => unlockPending(inTx, d.db, d.audit, now)],
  ["points expiry", (inTx, d, now) => expireLots(inTx, d.db, d.audit, now)],
  ["points expiry reminders", (inTx, d, now) => remindExpiring(inTx, d.db, d.outbox, now)],
  ["voucher reminders", (inTx, d, now) => voucherReminders(inTx, d.db, d.outbox, now)],
  ["care reminders", (inTx, d, now) => careReminders(inTx, d.db, d.outbox, now)],
  ["tier check", (inTx, d, now) => checkTiers(inTx, d.db, d, now)],
];

export const clubDueJobs = (deps: ClubDueDeps): DueJob[] =>
  CLUB_DUE.map(([name, run]) => ({
    name,
    run: async () => run((work) => deps.db.transaction(work), deps, await deps.clock.now()),
  }));
