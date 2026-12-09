import type { OpenAPIHono } from "@hono/zod-openapi";
import { count, desc, isNotNull } from "drizzle-orm";
import type { z } from "zod";
import { bookingTermsSettingsRoute, publishBookingTermsRoute } from "@wg/contract";
import type { BookingTermsVersionView, Translated } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { depositRuleOf, termsInForce } from "../bookings/terms.js";
import type { Db } from "../db/client.js";
import { isUniqueViolation } from "../db/errors.js";
import { booking, bookingTermsVersion, termsAcceptance } from "../db/schema/index.js";
import { Conflict } from "../jobs/change.js";
import { mytIso } from "../time.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

type Row = typeof bookingTermsVersion.$inferSelect;
type View = z.infer<typeof BookingTermsVersionView>;

const BOOKING_TERMS: Area = { name: "booking_terms", needsPassword: true, refreshes: ["booking-terms"] };

const snapshot = (row: Row) => ({
  version: row.version,
  cutoffHours: row.cutoffHours,
  depositRule: depositRuleOf(row.depositRule),
  body: row.body,
});

// newest first, each with the Bookings made under it and the Customers who accepted it
async function versions(db: Pick<Db, "select">, now: Date): Promise<View[]> {
  const [rows, inForce, booked, accepted] = await Promise.all([
    db.select().from(bookingTermsVersion).orderBy(desc(bookingTermsVersion.version)),
    termsInForce(db, now),
    db
      .select({ id: booking.termsVersionId, n: count() })
      .from(booking)
      .where(isNotNull(booking.termsVersionId))
      .groupBy(booking.termsVersionId),
    db
      .select({ id: termsAcceptance.termsVersionId, n: count() })
      .from(termsAcceptance)
      .groupBy(termsAcceptance.termsVersionId),
  ]);
  const tally = (counts: { id: string | null; n: number }[], id: string) => counts.find((c) => c.id === id)?.n ?? 0;
  return rows.map((row) => ({
    id: row.id,
    version: row.version,
    body: row.body as z.infer<typeof Translated>,
    cutoffHours: row.cutoffHours,
    depositRule: depositRuleOf(row.depositRule),
    publishedAt: mytIso(row.publishedAt),
    inForce: row.id === inForce?.id,
    bookings: tally(booked, row.id),
    customers: tally(accepted, row.id),
  }));
}

export function bookingTermsRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock } = deps;

  app.openapi(bookingTermsSettingsRoute, async (c) => {
    const refused = mayReadArea(c, BOOKING_TERMS);
    if (refused) return refused;
    return c.json({ versions: await versions(db, await clock.now()) }, 200);
  });

  // a new version only; Bookings point at the version they accepted, so none of them change
  app.openapi(publishBookingTermsRoute, async (c) => {
    const input = c.req.valid("json");
    const now = await clock.now();
    const result = await saveArea(c, deps, BOOKING_TERMS, async (tx) => {
      const [latest] = await tx.select().from(bookingTermsVersion).orderBy(desc(bookingTermsVersion.version)).limit(1);
      if ((latest?.version ?? null) !== input.replaces) throw new Conflict("conflict");
      const row = await tx
        .insert(bookingTermsVersion)
        .values({
          version: (latest?.version ?? 0) + 1,
          body: input.body,
          cutoffHours: input.cutoffHours,
          depositRule: input.depositRule,
          publishedAt: now,
        })
        .returning()
        .then(([r]) => r!)
        .catch((e: unknown) => {
          // two published from the same version at once
          throw isUniqueViolation(e) ? new Conflict("conflict") : e;
        });
      return { saved: row, changed: { before: latest ? snapshot(latest) : null, after: snapshot(row) } };
    });
    if ("refused" in result) return result.refused;
    const published = (await versions(db, now)).find((v) => v.id === result.saved.id)!;
    return c.json(published, 201);
  });
}
