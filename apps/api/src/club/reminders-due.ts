import type { LANGUAGES } from "@wg/contract";
import { and, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { InTx } from "../bookings/no-shows.js";
import type { Db } from "../db/client.js";
import { careReminder, customer, reward, vehicle, voucher } from "../db/schema/index.js";
import { vehicleName } from "../jobs/messages.js";
import type { Outbox } from "../messages/outbox.js";
import { DAY } from "../time.js";
import { reminderAt } from "./lots-due.js";
import { dayOnly, tellCustomer } from "./messages.js";

type Reader = Pick<Db, "select">;
type Language = (typeof LANGUAGES)[number];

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
      const [to] = await tx
        .select({ language: customer.messageLanguage })
        .from(customer)
        .where(eq(customer.id, claimed.customerId));
      const [from] = claimed.rewardId
        ? await tx.select({ name: reward.name }).from(reward).where(eq(reward.id, claimed.rewardId))
        : [];
      const names = from?.name as Partial<Record<Language, string>> | undefined;
      const language = to!.language;
      await tellCustomer(tx, outbox, claimed.customerId, {
        event: "voucher.expiring",
        template: "voucherExpiring",
        values: {
          name: names ? (names[language] ?? names.en ?? "") : WELCOME[language],
          date: dayOnly(claimed.expiresAt),
        },
        params: { voucherId: claimed.id, expiresAt: claimed.expiresAt.toISOString() },
      });
    });
  }
}

// a coated car's Care Reminder goes to its owner at 10:00 on the due date, once per count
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
      const [car] = await tx.select().from(vehicle).where(eq(vehicle.id, vehicleId));
      if (!car?.ownerCustomerId) return;
      await tellCustomer(tx, outbox, car.ownerCustomerId, {
        event: "care_reminder.due",
        template: "careReminder",
        values: { vehicle: vehicleName(car) },
        params: { vehicleId, dueOn: claimed.dueOn },
      });
    });
  }
}
