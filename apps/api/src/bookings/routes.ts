import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { bookingAvailabilityRoute, bookingCreateRoute, bookingOptionsRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { newToken, sha256 } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { isDeadlock, isExclusionViolation } from "../db/errors.js";
import {
  bayClaim,
  booking,
  bookingLine,
  branch,
  customer,
  onlineCheckout,
  ownershipTransfer,
  termsAcceptance,
  vehicle,
} from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import type { Outbox } from "../messages/outbox.js";
import { numberSettings } from "../settings.js";
import { addDays, MINUTE, mytDay } from "../time.js";
import { bookingAudit } from "./audit.js";
import { sendBookingConfirmed } from "./confirmed.js";
import { addOnRules, menuFor, pickServices } from "./menu.js";
import { depositRule, totals } from "./pricing.js";
import { heaviest, loadBranch, roundToGrid, WINDOW } from "./schedule.js";
import { currentTerms } from "./terms.js";

type Ctx = Context<AppEnv>;
type Tx = Pick<Db, "select" | "insert">;
type BookingRequest = { branchId: string; vehicleId: string; serviceIds: string[] };
type NewBooking = typeof booking.$inferSelect;

export const HOLD_MINUTES = 15;

class JustTaken extends Error {}

// no 0/O or 1/I, so it reads out loud at the counter
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newBookingCode = () =>
  `B${Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("")}`;

// the checkout the Customer pays the Deposit through, open as long as the hold
async function openDepositCheckout(tx: Tx, held: NewBooking & { holdExpiresAt: Date }) {
  const [checkout] = await tx
    .insert(onlineCheckout)
    .values({
      purpose: "deposit",
      bookingId: held.id,
      amountSen: held.depositRequiredSen,
      expiresAt: held.holdExpiresAt,
      status: "open",
    })
    .returning({ id: onlineCheckout.id });
  return checkout!.id;
}

// a held Booking waits for its Deposit; any other is confirmed now
export async function holdOrConfirm(tx: Tx, outbox: Outbox, made: NewBooking) {
  const { holdExpiresAt } = made;
  if (holdExpiresAt) return openDepositCheckout(tx, { ...made, holdExpiresAt });
  await sendBookingConfirmed(tx, outbox, made.id);
  return null;
}

export function bookingRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  // someone else's Vehicle, or no Vehicle at all, looks the same from outside
  async function bookingContext(c: Ctx, { branchId, vehicleId }: Omit<BookingRequest, "serviceIds">) {
    const member = c.get("member");
    const [car] = await db.select().from(vehicle).where(eq(vehicle.id, vehicleId));
    if (!car?.ownerCustomerId || !can(member, "booking.create", { customerId: car.ownerCustomerId }).ok) {
      return { refused: problem(c, 404, "not-found") };
    }
    const [held] = await db
      .select({ id: ownershipTransfer.id })
      .from(ownershipTransfer)
      .where(and(eq(ownershipTransfer.vehicleId, car.id), eq(ownershipTransfer.status, "held")))
      .limit(1);
    if (held) return { refused: problem(c, 409, "vehicle-held") };
    const [place] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
    if (!place) return { refused: problem(c, 404, "not-found") };
    const [owner] = await db.select({ tier: customer.tier }).from(customer).where(eq(customer.id, car.ownerCustomerId));
    const key = `tier.${owner!.tier}.discount_pct` as const;
    const tierDiscountPct = (await numberSettings(db, [key]))[key];
    return { car, branchId, tierDiscountPct, menu: await menuFor(db, branchId, car.sizeClass) };
  }

  // the picked Services checked against the Branch's menu and the Add-on rules
  async function resolveBookingRequest(c: Ctx, request: BookingRequest) {
    const context = await bookingContext(c, request);
    if ("refused" in context) return { refused: context.refused };
    const picked = pickServices(context.menu, request.serviceIds);
    if (!picked.ok) {
      return { refused: problem(c, 422, picked.slug, { errors: [{ path: "serviceIds", message: picked.message }] }) };
    }
    const workMin = roundToGrid(picked.items.reduce((sum, i) => sum + i.durationMin, 0));
    const now = await clock.now();
    const { "booking.lead_minutes": leadMin } = await numberSettings(db, ["booking.lead_minutes"]);
    return {
      ...context,
      items: picked.items,
      price: totals(picked.items, context.tierDiscountPct, await depositRule(db)),
      workMin,
      bayType: heaviest(picked.items.map((i) => i.bayType)),
      now,
      leadMs: leadMin * MINUTE,
      schedule: await loadBranch(db, request.branchId, now),
    };
  }

  type Resolved = Exclude<Awaited<ReturnType<typeof resolveBookingRequest>>, { refused: unknown }>;

  // what the loser of a race sees instead
  async function nextStarts(resolved: Resolved, after: Date, count = 3) {
    const { now, schedule, workMin, leadMs, bayType } = resolved;
    const slots = [];
    const lastDay = mytDay(new Date(now.getTime() + WINDOW));
    for (let day = mytDay(after); day <= lastDay; day = addDays(day, 1)) {
      slots.push(...schedule.slotsOn(day, workMin, leadMs).filter((s) => s.start > after));
    }
    const free = await schedule.withFreeBays(db, slots, bayType);
    return free.slice(0, count).map((s) => s.start.toISOString());
  }

  app.openapi(bookingCreateRoute, async (c) => {
    const { start: startAt, acceptTermsVersion, ...request } = c.req.valid("json");
    const resolved = await resolveBookingRequest(c, request);
    if ("refused" in resolved) return resolved.refused;
    const customerId = resolved.car.ownerCustomerId!;
    const start = new Date(startAt);
    const slot = resolved.schedule
      .slotsOn(mytDay(start), resolved.workMin, resolved.leadMs)
      .find((s) => s.start.getTime() === start.getTime());
    if (!slot) return problem(c, 422, "start-not-offered");
    const terms = await currentTerms(db, customerId, resolved.now);
    if (terms && !terms.acceptedAt && acceptTermsVersion !== terms.version) {
      return problem(c, 422, "terms-not-accepted");
    }

    const loginId = c.get("auth").login.id;
    const record = bookingAudit(c, audit, { branchId: resolved.branchId, customerId });
    const { depositSen } = resolved.price;
    const holdExpiresAt = depositSen > 0 ? new Date(resolved.now.getTime() + HOLD_MINUTES * MINUTE) : null;
    const made = await db
      .transaction(async (tx) => {
        const [free] = await resolved.schedule.withFreeBays(tx, [slot], resolved.bayType);
        if (!free) throw new JustTaken();
        const timeRange = `[${slot.start.toISOString()},${slot.end.toISOString()})`;
        if (terms && !terms.acceptedAt) {
          await tx
            .insert(termsAcceptance)
            .values({ customerId, termsVersionId: terms.id, acceptedAt: resolved.now, channel: "online" })
            .onConflictDoNothing();
        }
        const [row] = await tx
          .insert(booking)
          .values({
            code: newBookingCode(),
            branchId: resolved.branchId,
            bayId: free.bay.id,
            timeRange,
            customerId,
            vehicleId: resolved.car.id,
            kind: "service",
            status: holdExpiresAt ? "tentative" : "confirmed",
            holdExpiresAt,
            sizeClass: resolved.car.sizeClass,
            termsVersionId: terms?.id ?? null,
            depositRequiredSen: depositSen,
            source: "online",
            createdByLoginId: loginId,
            qrTokenHash: sha256(newToken()),
          })
          .returning();
        const lines = resolved.items.map((item) => ({
          serviceId: item.id,
          priceSen: item.priceSen,
          durationMin: item.durationMin,
        }));
        await tx.insert(bookingLine).values(lines.map((line, seq) => ({ ...line, bookingId: row!.id, seq: seq + 1 })));
        await tx.insert(bayClaim).values({ bayId: free.bay.id, timeRange, bookingId: row!.id });
        await record(
          {
            action: "booking.create",
            targetType: "booking",
            targetId: row!.id,
            after: { status: row!.status, bay: free.bay.code, start: slot.start, end: slot.end, lines, depositSen },
          },
          tx,
        );
        const checkoutId = await holdOrConfirm(tx, outbox, row!);
        return { row: row!, bay: free.bay, lines, checkoutId };
      })
      .catch((e: unknown) => {
        // two holds inserting the same Bay time at once can deadlock on the check; Postgres aborts one
        if (e instanceof JustTaken || isExclusionViolation(e) || isDeadlock(e)) return undefined;
        throw e;
      });
    if (!made) return problem(c, 409, "just-taken", { nextStarts: await nextStarts(resolved, slot.start) });

    const { row, bay, lines, checkoutId } = made;
    return c.json(
      {
        id: row.id,
        code: row.code,
        status: row.status,
        branchId: row.branchId,
        vehicleId: row.vehicleId,
        bay,
        start: slot.start.toISOString(),
        readyAt: slot.end.toISOString(),
        holdExpiresAt: holdExpiresAt?.toISOString() ?? null,
        lines,
        ...resolved.price,
        checkoutId,
        termsVersion: terms?.version ?? null,
      },
      201,
    );
  });

  app.openapi(bookingOptionsRoute, async (c) => {
    const { branchId, vehicleId } = c.req.valid("query");
    const context = await bookingContext(c, { branchId, vehicleId });
    if ("refused" in context) return context.refused;
    const terms = await currentTerms(db, context.car.ownerCustomerId!, await clock.now());
    return c.json(
      {
        branchId,
        vehicleId,
        sizeClass: context.car.sizeClass,
        services: context.menu.map(({ id, code, name, bayType, isAddOn, priceSen, durationMin }) => ({
          id,
          code,
          name,
          bayType,
          isAddOn,
          priceSen,
          durationMin,
        })),
        addOnRules: addOnRules(context.menu),
        tierDiscountPct: context.tierDiscountPct,
        terms: terms ? { version: terms.version, acceptedAt: terms.acceptedAt?.toISOString() ?? null } : null,
      },
      200,
    );
  });

  app.openapi(bookingAvailabilityRoute, async (c) => {
    const { date, ...request } = c.req.valid("query");
    const resolved = await resolveBookingRequest(c, request);
    if ("refused" in resolved) return resolved.refused;
    const slots = resolved.schedule.slotsOn(date, resolved.workMin, resolved.leadMs);
    const free = await resolved.schedule.withFreeBays(db, slots, resolved.bayType);
    return c.json(
      {
        date,
        durationMin: resolved.workMin,
        bayType: resolved.bayType,
        starts: free.map((s) => ({ start: s.start.toISOString(), readyAt: s.end.toISOString() })),
        ...resolved.price,
        holdMinutes: HOLD_MINUTES,
      },
      200,
    );
  });
}
