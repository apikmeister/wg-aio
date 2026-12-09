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

type StoredRule = { refundBeforeCutoff?: boolean; keepInsideCutoff?: boolean; keepOnNoShow?: boolean };

// a no-show is always inside the cut-off
export function depositRuleOf(stored: unknown) {
  const rule = (stored ?? {}) as StoredRule;
  const keepInsideCutoff = rule.keepInsideCutoff ?? true;
  return {
    refundBeforeCutoff: rule.refundBeforeCutoff ?? true,
    keepInsideCutoff,
    keepOnNoShow: rule.keepOnNoShow ?? keepInsideCutoff,
  };
}

const DEFAULT_CUTOFF_HOURS = 24;

// the version a Booking is bound to; one not bound yet (staff-made, before check-in) goes by the current one
export async function bookingTerms(db: Pick<Db, "select">, termsVersionId: string | null, now: Date) {
  const [terms] = await db
    .select({ cutoffHours: bookingTermsVersion.cutoffHours, rule: bookingTermsVersion.depositRule })
    .from(bookingTermsVersion)
    .where(termsVersionId ? eq(bookingTermsVersion.id, termsVersionId) : lte(bookingTermsVersion.publishedAt, now))
    .orderBy(desc(bookingTermsVersion.publishedAt))
    .limit(1);
  const rule = depositRuleOf(terms?.rule);
  const cutoffHours = terms?.cutoffHours ?? DEFAULT_CUTOFF_HOURS;
  return {
    cutoffHours,
    cutoffAt: (start: Date) => new Date(start.getTime() - cutoffHours * HOUR),
    keepsOnCancel: (insideCutoff: boolean) => (insideCutoff ? rule.keepInsideCutoff : !rule.refundBeforeCutoff),
    keepsOnNoShow: rule.keepOnNoShow,
  };
}
