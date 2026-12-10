import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Translated } from "@wg/contract";
import type { Db } from "../db/client.js";
import { booking, branch, job } from "../db/schema/index.js";

export const branchName = { id: branch.id, code: branch.code, name: branch.name, doesFilm: branch.doesFilm };

export async function branchesByName<T extends typeof branchName>(db: Db, fields: T) {
  const rows = await db
    .select(fields)
    .from(branch)
    .orderBy(asc(sql`${branch.name}->>'en'`), asc(branch.code));
  return rows.map((b) => ({ ...b, name: b.name as z.infer<typeof Translated> }));
}

const memberBranch = { ...branchName, appointmentRecommended: branch.appointmentRecommended, phone: branch.phone };

// a Branch's line takes WhatsApp too, as on the public site
const withContact = <T extends { phone: string; name: unknown }>(b: T) => ({
  ...b,
  name: b.name as z.infer<typeof Translated>,
  whatsapp: b.phone,
});

export const memberBranches = async (db: Db) => (await branchesByName(db, memberBranch)).map(withContact);

export async function memberBranchById(db: Pick<Db, "select">, id: string) {
  const [row] = await db.select(memberBranch).from(branch).where(eq(branch.id, id));
  return row && withContact(row);
}

// where the Customer last went, or is booked to go next
export async function lastBranchId(db: Pick<Db, "select">, customerId: string) {
  const [booked] = await db
    .select({ branchId: booking.branchId, at: sql<string>`lower(${booking.timeRange})` })
    .from(booking)
    .where(
      and(eq(booking.customerId, customerId), inArray(booking.status, ["confirmed", "checked_in", "no_show"])),
    )
    .orderBy(desc(sql`lower(${booking.timeRange})`))
    .limit(1);
  const [worked] = await db
    .select({ branchId: job.branchId, at: sql<string>`lower(${job.occupiedRange})` })
    .from(job)
    .where(and(eq(job.customerId, customerId), ne(job.step, "cancelled")))
    .orderBy(desc(sql`lower(${job.occupiedRange})`))
    .limit(1);
  const latest = [booked, worked]
    .filter((v) => !!v)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())[0];
  return latest?.branchId ?? null;
}
