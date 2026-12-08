import { and, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { Language } from "@wg/contract";
import type { AuditWriter } from "../audit.js";
import type { InTx } from "../bookings/no-shows.js";
import type { Db } from "../db/client.js";
import { careReminder, reward, vehicle, voucher } from "../db/schema/index.js";
import { vehicleName } from "../jobs/messages.js";
import { inLanguage, tellCustomer } from "../messages/customer.js";
import type { Outbox } from "../messages/outbox.js";
import { DAY } from "../time.js";
import { dayOnly } from "./messages.js";
import { reminderAt } from "./schedule.js";

type Reader = Pick<Db, "select">;

const VOUCHER_REMINDER_DAYS = 14;
const WELCOME: Record<Language, string> = {
  en: "Welcome Ceramic Coating",
  ms: "Salutan Seramik Selamat Datang",
  "zh-CN": "欢迎礼陶瓷镀膜",
};

export const voucherReminderAt = (expiresAt: Date) => reminderAt(expiresAt, VOUCHER_REMINDER_DAYS);

// 10:00 MYT on a date column, n days before it
const tenAm = (day: unknown, daysBefore = 0) =>
  sql`((${day})::date - ${daysBefore}::int + time '10:00') AT TIME ZONE 'Asia/Kuala_Lumpur'`;
const mytDate = (at: unknown) => sql`((${at}) AT TIME ZONE 'Asia/Kuala_Lumpur')::date`;

// an unused Voucher lapses at its expiry, and nothing comes back for it
export async function expireVouchers(inTx: InTx, audit: AuditWriter, now: Date) {
  await inTx(async (tx) => {
    const lapsed = await tx
      .update(voucher)
      .set({ status: "expired" })
      .where(and(eq(voucher.status, "active"), lte(voucher.expiresAt, now)))
      .returning();
    for (const v of lapsed) {
      await audit.write(
        {
          action: "voucher.expire",
          actorLoginId: null,
          customerId: v.customerId,
          targetType: "voucher",
          targetId: v.id,
          before: { status: "active" },
          after: { status: "expired", expiresAt: v.expiresAt.toISOString() },
        },
        {},
        tx,
      );
    }
  });
}

// each active Voucher gets one reminder 14 days before it expires, at 10:00
export async function voucherReminders(inTx: InTx, db: Reader, outbox: Outbox, now: Date) {
  const due = and(
    eq(voucher.status, "active"),
    isNull(voucher.remindedAt),
    gt(voucher.expiresAt, now),
    lte(voucher.expiresAt, new Date(now.getTime() + (VOUCHER_REMINDER_DAYS + 1) * DAY)),
    sql`${tenAm(mytDate(voucher.expiresAt), VOUCHER_REMINDER_DAYS)} <= ${now.toISOString()}::timestamptz`,
  );
  const waiting = await db.select({ id: voucher.id }).from(voucher).where(due);
  for (const { id } of waiting) {
    await inTx(async (tx) => {
      const [claimed] = await tx
        .update(voucher)
        .set({ remindedAt: now })
        .where(and(eq(voucher.id, id), due))
        .returning();
      if (!claimed) return;
      const [from] = claimed.rewardId
        ? await tx.select({ name: reward.name }).from(reward).where(eq(reward.id, claimed.rewardId))
        : [];
      await tellCustomer(tx, outbox, claimed.customerId, {
        event: "voucher.expiring",
        template: "voucherExpiring",
        values: (language) => ({
          name: from ? inLanguage(from.name, language) : WELCOME[language],
          date: dayOnly(claimed.expiresAt),
        }),
        params: { voucherId: claimed.id, expiresAt: claimed.expiresAt.toISOString() },
      });
    });
  }
}

// a coated Vehicle's Care Reminder goes to its owner at 10:00 on the due date, once per count
export async function careReminders(inTx: InTx, db: Reader, outbox: Outbox, now: Date) {
  const due = and(
    eq(careReminder.paused, false),
    sql`${tenAm(careReminder.dueOn)} <= ${now.toISOString()}::timestamptz`,
    or(isNull(careReminder.lastSentAt), sql`${careReminder.lastSentAt} < ${tenAm(careReminder.dueOn)}`),
  );
  const waiting = await db
    .select({ vehicleId: careReminder.vehicleId })
    .from(careReminder)
    .innerJoin(vehicle, eq(vehicle.id, careReminder.vehicleId))
    .where(and(due, isNotNull(vehicle.ownerCustomerId)));
  for (const { vehicleId } of waiting) {
    await inTx(async (tx) => {
      const [claimed] = await tx
        .update(careReminder)
        .set({ lastSentAt: now })
        .where(and(eq(careReminder.vehicleId, vehicleId), due))
        .returning();
      if (!claimed) return;
      const [owned] = await tx.select().from(vehicle).where(eq(vehicle.id, vehicleId));
      if (!owned?.ownerCustomerId) return;
      await tellCustomer(tx, outbox, owned.ownerCustomerId, {
        event: "care_reminder.due",
        template: "careReminder",
        values: { vehicle: vehicleName(owned) },
        params: { vehicleId, dueOn: claimed.dueOn },
      });
    });
  }
}
