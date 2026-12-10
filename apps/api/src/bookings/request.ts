import type { Context } from "hono";
import { eq } from "drizzle-orm";
import type { AppEnv, Deps } from "../app.js";
import { NEW_CUSTOMER_TIER, NOBODY } from "../customers.js";
import { branch, customer, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { numberSettings } from "../settings.js";
import { discountPctFor } from "../tier-discount.js";
import { addDays, MINUTE, mytDay } from "../time.js";
import { addOnRules, bookable, menuFor, pickServices } from "./menu.js";
import { depositRule, totals } from "./pricing.js";
import { heaviest, loadBranch, roundToGrid, WINDOW } from "./schedule.js";
import type { BranchSchedule, FreeBayOptions } from "./schedule.js";
import type { Db } from "../db/client.js";
import type { BayType } from "../catalogue.js";
import { bookingTerms, currentTerms } from "./terms.js";

type Ctx = Context<AppEnv>;
// some work at a Branch, timed by its calendar
export type TimedWork = { now: Date; schedule: BranchSchedule; workMin: number; leadMs: number; bayType: BayType };
type Priced = TimedWork & { price: ReturnType<typeof totals> };

export const HOLD_MINUTES = 15;
export type OwnedVehicle = typeof vehicle.$inferSelect & { ownerCustomerId: string };
// a Vehicle in a Garage, or a new Customer's that staff add with the Booking
export type BookedVehicle = { id: string | null; ownerCustomerId: string | null; sizeClass: OwnedVehicle["sizeClass"] };
type MenuContext<V extends BookedVehicle = BookedVehicle> = {
  vehicle: V;
  branchId: string;
  tierDiscountPct: number;
  menu: Awaited<ReturnType<typeof menuFor>>;
};

// the same menu, prices and starts whoever books: the Customer online or staff at the counter
export function bookingRequests({ db, clock }: Pick<Deps, "db" | "clock">) {
  // the Branch's menu for the Vehicle's Size Class, at its owner's Tier discount
  async function menuContext<V extends BookedVehicle>(c: Ctx, branchId: string, booked: V) {
    const [place] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
    if (!place) return { refused: problem(c, 404, "not-found") };
    const [holder] = booked.ownerCustomerId
      ? await db.select({ tier: customer.tier }).from(customer).where(eq(customer.id, booked.ownerCustomerId))
      : [{ tier: NEW_CUSTOMER_TIER }];
    const tierDiscountPct = await discountPctFor(db, holder!.tier);
    return { vehicle: booked, branchId, tierDiscountPct, menu: await menuFor(db, branchId, booked.sizeClass) };
  }

  // the picked Services checked against the Branch's menu and the Add-on rules, priced and timed
  async function resolve<C extends MenuContext>(c: Ctx, context: C, serviceIds: string[]) {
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
  async function options<V extends BookedVehicle>(context: MenuContext<V>) {
    const terms = await currentTerms(db, context.vehicle.ownerCustomerId ?? NOBODY, await clock.now());
    return {
      branchId: context.branchId,
      vehicleId: context.vehicle.id as V["id"],
      sizeClass: context.vehicle.sizeClass,
      services: context.menu.map(bookable),
      addOnRules: addOnRules(context.menu),
      tierDiscountPct: context.tierDiscountPct,
      terms: terms ? { version: terms.version, acceptedAt: terms.acceptedAt?.toISOString() ?? null } : null,
    };
  }

  // the starts with their prices, and which would already be past the change cut-off
  async function availability(resolved: Priced, date: string) {
    const free = await freeStarts(db, resolved, date);
    const terms = await bookingTerms(db, null, resolved.now);
    const starts = free.starts.map((s) => ({
      ...s,
      changeViaBranch: resolved.now >= terms.cutoffAt(new Date(s.start)),
    }));
    return { ...free, starts, ...resolved.price, holdMinutes: HOLD_MINUTES, cutoffHours: terms.cutoffHours };
  }

  return { menuContext, resolve, options, availability };
}

export type Resolved = Exclude<
  Awaited<ReturnType<ReturnType<typeof bookingRequests>["resolve"]>>,
  { refused: unknown }
>;

type Timing = Omit<TimedWork, "bayType">;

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

// every start on the day with a suitable Bay free for the whole work
export async function freeStarts(db: Pick<Db, "select">, work: TimedWork, date: string, options: FreeBayOptions = {}) {
  const slots = work.schedule.slotsOn(date, work.workMin, work.leadMs);
  const free = await work.schedule.withFreeBays(db, slots, work.bayType, options);
  const hours = work.schedule.hoursOn(date);
  return {
    date,
    durationMin: work.workMin,
    bayType: work.bayType,
    hours: hours ? { opensAt: hours.open.toISOString(), closesAt: hours.close.toISOString() } : null,
    starts: free.map((s) => ({ start: s.start.toISOString(), readyAt: s.end.toISOString() })),
  };
}
