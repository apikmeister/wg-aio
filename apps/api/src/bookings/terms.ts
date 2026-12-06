import { and, desc, eq, lte } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { bookingTermsVersion, termsAcceptance } from "../db/schema/index.js";

// the latest published version is the current one
export async function currentTerms(db: Pick<Db, "select">, customerId: string, now: Date) {
  const [current] = await db
    .select({ id: bookingTermsVersion.id, version: bookingTermsVersion.version })
    .from(bookingTermsVersion)
    .where(lte(bookingTermsVersion.publishedAt, now))
    .orderBy(desc(bookingTermsVersion.publishedAt), desc(bookingTermsVersion.version))
    .limit(1);
  if (!current) return undefined;
  const [accepted] = await db
    .select({ at: termsAcceptance.acceptedAt })
    .from(termsAcceptance)
    .where(and(eq(termsAcceptance.customerId, customerId), eq(termsAcceptance.termsVersionId, current.id)));
  return { ...current, acceptedAt: accepted?.at ?? null };
}
