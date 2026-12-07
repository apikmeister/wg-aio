import { and, asc, between, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { BayType } from "../catalogue.js";
import type { Db } from "../db/client.js";
import { bay, bayClaim, branchHours, closedDate } from "../db/schema/index.js";
import { addDays, DAY, MINUTE, mytAt, mytDay } from "../time.js";

export type Slot = { start: Date; end: Date };

// Booking statuses that hold Bay time
export const ON_THE_BOARD = ["tentative", "confirmed"] as const;

export const GRID = 30 * MINUTE;
export const WINDOW = 30 * DAY;
// a Bay takes its own type of work and anything lighter
const WEIGHT: Record<BayType, number> = { wash: 0, general: 1, film: 2 };
// multi-day work can't run on forever looking for open days
const LONGEST_RUN_DAYS = 90;

export const suits = (bayType: BayType, need: BayType) => WEIGHT[bayType] >= WEIGHT[need];
export const heaviest = (types: BayType[]) => types.reduce<BayType>((a, b) => (WEIGHT[b] > WEIGHT[a] ? b : a), "wash");
export const roundToGrid = (minutes: number) => (Math.ceil((minutes * MINUTE) / GRID) * GRID) / MINUTE;
type Reader = Pick<Db, "select">;
// Bays to leave out, and a Booking whose own Bay time is being moved
export type FreeBayOptions = { except?: ReadonlySet<string> | undefined; movingBookingId?: string };

// one Branch's calendar and Bays, read once for a request
export async function loadBranch(db: Reader, branchId: string, now: Date) {
  const today = mytDay(now);
  const [hours, closed, bays] = await Promise.all([
    db.select().from(branchHours).where(eq(branchHours.branchId, branchId)),
    db
      .select({ date: closedDate.date })
      .from(closedDate)
      .where(
        and(
          or(eq(closedDate.branchId, branchId), isNull(closedDate.branchId)),
          between(closedDate.date, today, addDays(today, 30 + LONGEST_RUN_DAYS)),
        ),
      ),
    db
      .select({ id: bay.id, code: bay.code, type: bay.type })
      .from(bay)
      .where(and(eq(bay.branchId, branchId), eq(bay.active, true)))
      .orderBy(asc(bay.code)),
  ]);
  const closedDays = new Set(closed.map((c) => c.date));

  function hoursOn(day: string) {
    if (closedDays.has(day)) return undefined;
    const h = hours.find((r) => r.weekday === new Date(`${day}T00:00:00Z`).getUTCDay());
    if (!h?.opensAt || !h.closesAt) return undefined;
    return { open: mytAt(day, h.opensAt.slice(0, 5)), close: mytAt(day, h.closesAt.slice(0, 5)) };
  }

  // work counts only while the Branch is open; the Bay stays blocked overnight
  function finishAfter(start: Date, workMin: number) {
    let left = workMin * MINUTE;
    let day = mytDay(start);
    for (let i = 0; i < LONGEST_RUN_DAYS; i++, day = addDays(day, 1)) {
      const h = hoursOn(day);
      if (!h || start >= h.close) continue;
      const from = start > h.open ? start : h.open;
      const take = Math.min(left, h.close.getTime() - from.getTime());
      left -= take;
      if (left <= 0) return new Date(from.getTime() + take);
    }
    return undefined;
  }

  // the opening minutes of the first `days` open days from this one, each by its own hours
  function openMinutes(day: string, days: number) {
    let total = 0;
    let left = days;
    for (let i = 0; i < LONGEST_RUN_DAYS && left > 0; i++, day = addDays(day, 1)) {
      const h = hoursOn(day);
      if (!h) continue;
      total += (h.close.getTime() - h.open.getTime()) / MINUTE;
      left--;
    }
    return total;
  }

  // the starts a day allows before looking at Bays: grid, opening hours and the booking window
  function slotsOn(day: string, workMin: number, leadMs: number): Slot[] {
    const h = hoursOn(day);
    if (!h) return [];
    const earliest = now.getTime() + leadMs;
    const latest = now.getTime() + WINDOW;
    // work that fits in a day stays inside it
    const fitsInADay = workMin * MINUTE <= h.close.getTime() - h.open.getTime();
    const slots: Slot[] = [];
    for (let s = Math.ceil(h.open.getTime() / GRID) * GRID; s < h.close.getTime(); s += GRID) {
      if (s < earliest || s > latest) continue;
      const start = new Date(s);
      const end = finishAfter(start, workMin);
      if (!end || (fitsInADay && end > h.close)) break;
      slots.push({ start, end });
    }
    return slots;
  }

  // lightest type first, so a wash only takes a General Bay when no Wash Bay is free
  const baysFor = (need: BayType) =>
    bays
      .filter((b) => WEIGHT[b.type] >= WEIGHT[need])
      .sort((a, b) => WEIGHT[a.type] - WEIGHT[b.type] || a.code.localeCompare(b.code));

  // every slot paired with the first suitable Bay free for all of it; a moving Booking's own time counts as free
  async function withFreeBays(
    via: Reader,
    slots: Slot[],
    need: BayType,
    { except, movingBookingId }: FreeBayOptions = {},
  ) {
    const candidates = baysFor(need).filter((b) => !except?.has(b.id));
    if (slots.length === 0 || candidates.length === 0) return [];
    const from = slots[0]!.start;
    const to = new Date(Math.max(...slots.map((s) => s.end.getTime())));
    const claims = await via
      .select({
        bayId: bayClaim.bayId,
        from: sql<string>`lower(${bayClaim.timeRange})`,
        to: sql<string>`upper(${bayClaim.timeRange})`,
      })
      .from(bayClaim)
      .where(
        and(
          inArray(
            bayClaim.bayId,
            candidates.map((b) => b.id),
          ),
          lt(sql`lower(${bayClaim.timeRange})`, to),
          gt(sql`upper(${bayClaim.timeRange})`, from),
          movingBookingId ? or(isNull(bayClaim.bookingId), ne(bayClaim.bookingId, movingBookingId)) : undefined,
        ),
      );
    const taken = claims.map((c) => ({ bayId: c.bayId, from: new Date(c.from), to: new Date(c.to) }));
    return slots.flatMap((slot) => {
      const free = candidates.find(
        (b) => !taken.some((c) => c.bayId === b.id && c.from < slot.end && c.to > slot.start),
      );
      return free ? [{ ...slot, bay: free }] : [];
    });
  }

  return { bays, baysFor, hoursOn, slotsOn, withFreeBays, finishAfter, openMinutes };
}

export type BranchSchedule = Awaited<ReturnType<typeof loadBranch>>;
