import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { customer, login } from "../db/schema/index.js";
import { newReferralCode } from "./tokens.js";

export type LoginRow = typeof login.$inferSelect;
type Language = LoginRow["uiLanguage"];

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
  theme: row.theme,
});

// the Login for a verified phone, claiming or creating its Customer as needed
export async function loginForPhone(db: Db, phone: string, language: Language | undefined) {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(login).where(eq(login.phone, phone)).for("update");
    if (existing?.disabledAt) return undefined;
    if (existing?.customerId) return existing;

    let [record] = await tx.select().from(customer).where(eq(customer.phone, phone)).for("update");
    if (record?.mergedIntoId) return undefined;
    if (!record) {
      [record] = await tx
        .insert(customer)
        .values({ phone, name: "", messageLanguage: language ?? "en", tier: "silver", referralCode: newReferralCode() })
        .returning();
    }
    if (existing) {
      const [linked] = await tx
        .update(login)
        .set({ customerId: record!.id })
        .where(eq(login.id, existing.id))
        .returning();
      return linked;
    }
    const [created] = await tx
      .insert(login)
      .values({ phone, customerId: record!.id, uiLanguage: language ?? record!.messageLanguage })
      .returning();
    return created;
  });
}
