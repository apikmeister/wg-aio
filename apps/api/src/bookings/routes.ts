import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { bookingAvailabilityRoute, bookingCreateRoute, bookingOptionsRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { memberFor } from "../auth/sessions.js";
import { newToken, sha256 } from "../auth/tokens.js";
import { bayClaim, booking, bookingLine, branch, customer, ownershipTransfer, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { numberSettings } from "../settings.js";
import { MINUTE, mytDay } from "../time.js";
import { addOnRules, menuFor, select } from "./menu.js";
import type { MenuItem } from "./menu.js";
import { addDays, heaviest, loadBranch, roundToGrid, WINDOW } from "./schedule.js";

type Ctx = Context<AppEnv>;

export const HOLD_MINUTES = 15;

class JustTaken extends Error {}
// the Bay exclusion constraint said no: someone else got there first
const isExclusionViolation = (e: unknown) =>
  ((e as { cause?: { code?: string } }).cause ?? (e as { code?: string })).code === "23P01";

// no 0/O or 1/I, so it reads out loud at the counter
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newBookingCode = () =>
  `B${Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("")}`;

const totals = (items: MenuItem[], tierDiscountPct: number) => {
  const totalSen = items.reduce((sum, i) => sum + i.priceSen, 0);
  return { totalSen, tierDiscountPct, estimatedTotalSen: totalSen - Math.round((totalSen * tierDiscountPct) / 100) };
};

export function bookingRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  // someone else's Vehicle, or no Vehicle at all, looks the same from outside
  async function bookingFor(c: Ctx, branchId: string, vehicleId: string) {
    const member = memberFor(c.get("auth").login);
    const [car] = await db.select().from(vehicle).where(eq(vehicle.id, vehicleId));
    if (!member || !car?.ownerCustomerId || !can(member, "booking.create", { customerId: car.ownerCustomerId }).ok) {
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
    return { member, car, branchId, tierDiscountPct, menu: await menuFor(db, branchId, car.sizeClass) };
  }

  // the picked Services checked against the Branch's menu and the Add-on rules
  async function plan(c: Ctx, q: { branchId: string; vehicleId: string; serviceIds: string[] }) {
    const b = await bookingFor(c, q.branchId, q.vehicleId);
    if ("refused" in b) return { refused: b.refused };
    const picked = select(b.menu, q.serviceIds);
    if (!picked.ok) {
      return { refused: problem(c, 422, picked.slug, { errors: [{ path: "serviceIds", message: picked.message }] }) };
    }
    const workMin = roundToGrid(picked.items.reduce((sum, i) => sum + i.durationMin, 0));
    const now = await clock.now();
    const { "booking.lead_minutes": leadMin } = await numberSettings(db, ["booking.lead_minutes"]);
    return {
      ...b,
      items: picked.items,
      workMin,
      bayType: heaviest(picked.items.map((i) => i.bayType)),
      now,
      leadMs: leadMin * MINUTE,
      schedule: await loadBranch(db, q.branchId, now),
    };
  }

  type Plan = Exclude<Awaited<ReturnType<typeof plan>>, { refused: unknown }>;

  // what the loser of a race sees instead
  async function nextStarts(p: Plan, after: Date, count = 3) {
    const slots = [];
    const lastDay = mytDay(new Date(p.now.getTime() + WINDOW));
    for (let day = mytDay(after); day <= lastDay; day = addDays(day, 1)) {
      slots.push(...p.schedule.slotsOn(day, p.workMin, p.leadMs).filter((s) => s.start > after));
    }
    const free = await p.schedule.withFreeBays(db, slots, p.bayType);
    return free.slice(0, count).map((s) => s.start.toISOString());
  }

  app.openapi(bookingCreateRoute, async (c) => {
    const body = c.req.valid("json");
    const p = await plan(c, body);
    if ("refused" in p) return p.refused;
    const start = new Date(body.start);
    const slot = p.schedule
      .slotsOn(mytDay(start), p.workMin, p.leadMs)
      .find((s) => s.start.getTime() === start.getTime());
    if (!slot) return problem(c, 422, "start-not-offered");

    const loginId = c.get("auth").login.id;
    const holdExpiresAt = new Date(p.now.getTime() + HOLD_MINUTES * MINUTE);
    const made = await db
      .transaction(async (tx) => {
        const [free] = await p.schedule.withFreeBays(tx, [slot], p.bayType);
        if (!free) throw new JustTaken();
        const timeRange = `[${slot.start.toISOString()},${slot.end.toISOString()})`;
        const [row] = await tx
          .insert(booking)
          .values({
            code: newBookingCode(),
            branchId: p.branchId,
            bayId: free.bay.id,
            timeRange,
            customerId: p.car.ownerCustomerId!,
            vehicleId: p.car.id,
            kind: "service",
            status: "tentative",
            holdExpiresAt,
            sizeClass: p.car.sizeClass,
            depositRequiredSen: 0,
            source: "online",
            createdByLoginId: loginId,
            qrTokenHash: sha256(newToken()),
          })
          .returning();
        const lines = p.items.map((i) => ({ serviceId: i.id, priceSen: i.priceSen, durationMin: i.durationMin }));
        await tx.insert(bookingLine).values(lines.map((l, seq) => ({ ...l, bookingId: row!.id, seq: seq + 1 })));
        await tx.insert(bayClaim).values({ bayId: free.bay.id, timeRange, bookingId: row!.id });
        await audit.write(
          {
            action: "booking.create",
            actorLoginId: loginId,
            branchId: p.branchId,
            customerId: row!.customerId,
            targetType: "booking",
            targetId: row!.id,
            after: { status: row!.status, bay: free.bay.code, start: slot.start, end: slot.end, lines },
          },
          { clientIp: c.get("clientIp") },
          tx,
        );
        return { row: row!, bay: free.bay, lines };
      })
      .catch((e: unknown) => {
        if (e instanceof JustTaken || isExclusionViolation(e)) return undefined;
        throw e;
      });
    if (!made) return problem(c, 409, "just-taken", { nextStarts: await nextStarts(p, slot.start) });

    const { row, bay, lines } = made;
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
        holdExpiresAt: holdExpiresAt.toISOString(),
        lines,
        ...totals(p.items, p.tierDiscountPct),
      },
      201,
    );
  });

  app.openapi(bookingOptionsRoute, async (c) => {
    const { branchId, vehicleId } = c.req.valid("query");
    const b = await bookingFor(c, branchId, vehicleId);
    if ("refused" in b) return b.refused;
    return c.json(
      {
        branchId,
        vehicleId,
        sizeClass: b.car.sizeClass,
        services: b.menu.map(({ id, code, name, bayType, isAddOn, priceSen, durationMin }) => ({
          id,
          code,
          name,
          bayType,
          isAddOn,
          priceSen,
          durationMin,
        })),
        addOnRules: addOnRules(b.menu),
        tierDiscountPct: b.tierDiscountPct,
      },
      200,
    );
  });

  app.openapi(bookingAvailabilityRoute, async (c) => {
    const q = c.req.valid("query");
    const p = await plan(c, q);
    if ("refused" in p) return p.refused;
    const slots = p.schedule.slotsOn(q.date, p.workMin, p.leadMs);
    const free = await p.schedule.withFreeBays(db, slots, p.bayType);
    return c.json(
      {
        date: q.date,
        durationMin: p.workMin,
        bayType: p.bayType,
        starts: free.map((s) => ({ start: s.start.toISOString(), readyAt: s.end.toISOString() })),
        ...totals(p.items, p.tierDiscountPct),
        holdMinutes: HOLD_MINUTES,
      },
      200,
    );
  });
}
