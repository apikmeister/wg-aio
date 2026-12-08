import { and, desc, eq, lte } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { bookingTermsVersion, termsAcceptance } from "../db/schema/index.js";
import { HOUR } from "../time.js";

// the latest published version is the one in force
export async function termsInForce(db: Pick<Db, "select">, now: Date) {
  const [current] = await db
    .select()
    .from(bookingTermsVersion)
    .where(lte(bookingTermsVersion.publishedAt, now))
    .orderBy(desc(bookingTermsVersion.publishedAt), desc(bookingTermsVersion.version))
    .limit(1);
  return current;
}

export async function currentTerms(db: Pick<Db, "select">, customerId: string, now: Date) {
  const current = await termsInForce(db, now);
  if (!current) return undefined;
  const [accepted] = await db
    .select({ at: termsAcceptance.acceptedAt })
    .from(termsAcceptance)
    .where(and(eq(termsAcceptance.customerId, customerId), eq(termsAcceptance.termsVersionId, current.id)));
  return { id: current.id, version: current.version, acceptedAt: accepted?.at ?? null };
}

type DepositRule = { refundBeforeCutoff?: boolean; keepInsideCutoff?: boolean; keepOnNoShow?: boolean };

const DEFAULT_CUTOFF_HOURS = 24;

// the version a Booking is bound to; one not bound yet (staff-made, before check-in) goes by the current one
export async function bookingTerms(db: Pick<Db, "select">, termsVersionId: string | null, now: Date) {
  const [terms] = await db
    .select({ cutoffHours: bookingTermsVersion.cutoffHours, rule: bookingTermsVersion.depositRule })
    .from(bookingTermsVersion)
    .where(termsVersionId ? eq(bookingTermsVersion.id, termsVersionId) : lte(bookingTermsVersion.publishedAt, now))
    .orderBy(desc(bookingTermsVersion.publishedAt))
    .limit(1);
  const rule = (terms?.rule ?? {}) as DepositRule;
  const cutoffHours = terms?.cutoffHours ?? DEFAULT_CUTOFF_HOURS;
  return {
    cutoffHours,
    cutoffAt: (start: Date) => new Date(start.getTime() - cutoffHours * HOUR),
    keepsOnCancel: (insideCutoff: boolean) =>
      insideCutoff ? (rule.keepInsideCutoff ?? true) : !(rule.refundBeforeCutoff ?? true),
    // a no-show is always inside the cut-off
    keepsOnNoShow: rule.keepOnNoShow ?? rule.keepInsideCutoff ?? true,
  };
}
