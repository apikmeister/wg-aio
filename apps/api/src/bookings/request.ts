import type { Context } from "hono";
import { eq } from "drizzle-orm";
import type { AppEnv, Deps } from "../app.js";
import { branch, customer, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { numberSettings } from "../settings.js";
import { discountPctFor } from "../tier-discount.js";
import { addDays, MINUTE, mytDay } from "../time.js";
import { addOnRules, menuFor, pickServices } from "./menu.js";
import { depositRule, totals } from "./pricing.js";
import { heaviest, loadBranch, roundToGrid, WINDOW } from "./schedule.js";
import type { BranchSchedule } from "./schedule.js";
import type { BayType } from "../catalogue.js";
import { vehicleHeld } from "./service.js";
import { currentTerms } from "./terms.js";

type Ctx = Context<AppEnv>;
type Priced = {
  schedule: BranchSchedule;
  workMin: number;
  leadMs: number;
  bayType: BayType;
  price: ReturnType<typeof totals>;
};

export const HOLD_MINUTES = 15;
export type OwnedVehicle = typeof vehicle.$inferSelect & { ownerCustomerId: string };

// the same menu, prices and starts whoever books: the Customer online or staff at the counter
export function bookingRequests({ db, clock }: Pick<Deps, "db" | "clock">) {
  // the Branch's menu for the Vehicle's Size Class, at its owner's Tier discount
  async function menuContext(c: Ctx, branchId: string, car: OwnedVehicle) {
    if (await vehicleHeld(db, car.id)) return { refused: problem(c, 409, "vehicle-held") };
    const [place] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
    if (!place) return { refused: problem(c, 404, "not-found") };
    const [owner] = await db.select({ tier: customer.tier }).from(customer).where(eq(customer.id, car.ownerCustomerId));
    const tierDiscountPct = await discountPctFor(db, owner!.tier);
    return { car, branchId, tierDiscountPct, menu: await menuFor(db, branchId, car.sizeClass) };
  }

  type MenuContext = Exclude<Awaited<ReturnType<typeof menuContext>>, { refused: unknown }>;

  // the picked Services checked against the Branch's menu and the Add-on rules, priced and timed
  async function resolve(c: Ctx, context: MenuContext, serviceIds: string[]) {
    const picked = pickServices(context.menu, serviceIds);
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
      schedule: await loadBranch(db, context.branchId, now),
    };
  }

  // what can be booked for the Vehicle, and whether its owner has accepted the current Booking Terms
  async function options(context: MenuContext) {
    const terms = await currentTerms(db, context.car.ownerCustomerId, await clock.now());
    return {
      branchId: context.branchId,
      vehicleId: context.car.id,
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
    };
  }

  // every start on the day with a suitable Bay free for the whole work
  async function availability(resolved: Priced, date: string) {
    const slots = resolved.schedule.slotsOn(date, resolved.workMin, resolved.leadMs);
    const free = await resolved.schedule.withFreeBays(db, slots, resolved.bayType);
    const hours = resolved.schedule.hoursOn(date);
    return {
      date,
      durationMin: resolved.workMin,
      bayType: resolved.bayType,
      hours: hours ? { opensAt: hours.open.toISOString(), closesAt: hours.close.toISOString() } : null,
      starts: free.map((s) => ({ start: s.start.toISOString(), readyAt: s.end.toISOString() })),
      ...resolved.price,
      holdMinutes: HOLD_MINUTES,
    };
  }

  return { menuContext, resolve, options, availability };
}

export type Resolved = Exclude<
  Awaited<ReturnType<ReturnType<typeof bookingRequests>["resolve"]>>,
  { refused: unknown }
>;

type Timing = Pick<Resolved, "now" | "schedule" | "workMin" | "leadMs">;

// the starts from this day to the end of the booking window
export function startsFrom({ now, schedule, workMin, leadMs }: Timing, from: Date) {
  const slots = [];
  const lastDay = mytDay(new Date(now.getTime() + WINDOW));
  for (let day = mytDay(from); day <= lastDay; day = addDays(day, 1))
    slots.push(...schedule.slotsOn(day, workMin, leadMs));
  return slots;
}

// one of the starts offered on its day, or undefined
export const offeredStart = ({ schedule, workMin, leadMs }: Timing, start: Date) =>
  schedule.slotsOn(mytDay(start), workMin, leadMs).find((s) => s.start.getTime() === start.getTime());

export const lineFields = (resolved: Pick<Resolved, "items">) =>
  resolved.items.map((item) => ({ serviceId: item.id, priceSen: item.priceSen, durationMin: item.durationMin }));
