import { and, asc, eq, isNull, or } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { booking, customer, job, login, payment } from "../db/schema/index.js";

type Reader = Pick<Db, "select">;
type JobRow = typeof job.$inferSelect;

// a Branch's Detailers who can take work now; `only` narrows it to one login
export async function activeDetailers(db: Reader, branchId: string, only?: string) {
  const rows = await db
    .select({ id: login.id, name: login.staffDisplayName })
    .from(login)
    .where(
      and(
        eq(login.staffRole, "detailer"),
        eq(login.staffActive, true),
        eq(login.staffBranchId, branchId),
        isNull(login.disabledAt),
        only ? eq(login.id, only) : undefined,
      ),
    )
    .orderBy(asc(login.staffDisplayName), asc(login.id));
  return rows.map((d) => ({ id: d.id, name: d.name ?? "" }));
}

export async function customerName(db: Reader, customerId: string) {
  const [owner] = await db
    .select({ id: customer.id, name: customer.name })
    .from(customer)
    .where(eq(customer.id, customerId));
  return owner!;
}

export async function bookingCode(db: Reader, bookingId: string | null) {
  if (!bookingId) return null;
  const [booked] = await db.select({ code: booking.code }).from(booking).where(eq(booking.id, bookingId));
  return booked?.code ?? null;
}

// the Deposit of the Job's Booking, the Job's own payments and the refunds of either, oldest first
export function jobPayments(db: Reader, row: Pick<JobRow, "id" | "bookingId">) {
  return db
    .select()
    .from(payment)
    .where(
      row.bookingId ? or(eq(payment.jobId, row.id), eq(payment.bookingId, row.bookingId)) : eq(payment.jobId, row.id),
    )
    .orderBy(asc(payment.paidAt), asc(payment.id));
}
