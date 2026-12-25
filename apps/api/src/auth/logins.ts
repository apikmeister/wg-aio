import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { customer, login } from "../db/schema/index.js";
import { noteClaim } from "../club/claim.js";
import { customerByPhone, newCustomerRow } from "../customers.js";

export type LoginRow = typeof login.$inferSelect;
type Language = LoginRow["uiLanguage"];
// a Login acting as its own Customer
export type CustomerLogin = { loginId: string; customerId: string };

// people sign in with an email or a phone, whichever they have
export const byIdentifier = (identifier: string) =>
  identifier.includes("@") ? sql`lower(${login.email}) = lower(${identifier})` : eq(login.phone, identifier);

export const meFor = (row: LoginRow, site: "club" | "admin") => ({
  id: row.id,
  site,
  customerId: row.customerId,
  staff:
    site === "admin" && row.staffRole && row.staffActive
      ? { role: row.staffRole, branchId: row.staffBranchId, displayName: row.staffDisplayName ?? "" }
      : null,
  uiLanguage: row.uiLanguage,
  theme: row.theme ?? ("system" as const),
});

// a merged record's phone signs in to the Login of the record it was merged into
async function keptLogin(tx: Pick<Db, "select" | "insert">, phone: string, language: Language | undefined) {
  const kept = (await customerByPhone(tx, phone))!;
  const [theirs] = await tx.select().from(login).where(eq(login.customerId, kept.id)).for("update");
  if (theirs) return theirs.disabledAt ? undefined : { row: theirs, joined: false };
  const [created] = await tx
    .insert(login)
    .values({ phone: kept.phone, customerId: kept.id, uiLanguage: language ?? kept.messageLanguage })
    .onConflictDoNothing()
    .returning();
  if (created) await noteClaim(tx, kept);
  return created && { row: created, joined: true };
}

// the Login for a verified phone, and whether this sign-in signed its Customer up
export async function loginForPhone(
  db: Db,
  phone: string,
  language: Language | undefined,
  now: Date,
): Promise<{ row: LoginRow; joined: boolean } | undefined> {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(login).where(eq(login.phone, phone)).for("update");
    if (existing?.customerId && !existing.disabledAt) return { row: existing, joined: false };

    let [record] = await tx.select().from(customer).where(eq(customer.phone, phone)).for("update");
    if (record?.mergedIntoId) return keptLogin(tx, phone, language);
    if (existing?.disabledAt) return undefined;
    if (record) {
      await noteClaim(tx, record);
    } else {
      [record] = await tx
        .insert(customer)
        .values(newCustomerRow({ phone, name: "", messageLanguage: language ?? "en" }, now))
        .returning();
    }
    if (existing) {
      const [linked] = await tx
        .update(login)
        .set({ customerId: record!.id })
        .where(eq(login.id, existing.id))
        .returning();
      return linked && { row: linked, joined: true };
    }
    const [created] = await tx
      .insert(login)
      .values({ phone, customerId: record!.id, uiLanguage: language ?? record!.messageLanguage })
      .returning();
    return created && { row: created, joined: true };
  });
}
