import type { paths } from "@wg/contract/client";
import { fromMytInput, toMytInput } from "@/lib/demo-time";
import { isLocale } from "@/lib/prefs";

export type Board = paths["/api/admin/board"]["get"]["responses"][200]["content"]["application/json"];
export type BoardBay = Board["bays"][number];
export type BoardItem = BoardBay["items"][number];
export type QueueEntry = Board["queue"][number];
export type AdminBranch =
  paths["/api/admin/branches"]["get"]["responses"][200]["content"]["application/json"]["branches"][number];

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_MIN = 24 * 60;
const SLOT_MIN = 30;

export const mytDay = (iso: string) => toMytInput(iso).slice(0, 10);
export const isDay = (v: string | undefined): v is string =>
  !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));
export const shiftDay = (day: string, by: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);

export const branchName = (b: Pick<AdminBranch, "name">, locale: string) =>
  (isLocale(locale) ? b.name[locale] : null) ?? b.name.en;

// minutes from the board day's MYT midnight, and back
export const minutesInto = (date: string, iso: string) =>
  (Date.parse(iso) - Date.parse(`${date}T00:00:00+08:00`)) / 60_000;
export const isoAt = (date: string, minutes: number) =>
  new Date(Date.parse(`${date}T00:00:00+08:00`) + minutes * 60_000).toISOString();

const clockMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export const byStart = (a: { start: string }, b: { start: string }) => Date.parse(a.start) - Date.parse(b.start);

// where a Job's Booking ended, when the Job runs past it
export const overrunFrom = (item: BoardItem) =>
  item.kind === "job" && item.booking && Date.parse(item.end) > Date.parse(item.booking.end) ? item.booking.end : null;

export type Span = { from: number; to: number };

// work outside opening hours shows at most an hour past them, so one late overrun can't stretch the day to midnight
const SPILL_MIN = 60;

// opening hours, widened a little for work outside them, on the 30-minute grid
export function visibleSpan(board: Board): Span {
  const opens = board.hours ? clockMinutes(board.hours.opensAt) : null;
  const closes = board.hours ? clockMinutes(board.hours.closesAt) : null;
  let from = opens ?? DAY_MIN;
  let to = closes ?? 0;
  for (const b of board.bays)
    for (const i of b.items) {
      const start = Math.max(0, minutesInto(board.date, i.start));
      const end = Math.min(DAY_MIN, minutesInto(board.date, i.end));
      if (end <= start) continue;
      from = Math.min(from, opens === null ? start : Math.max(start, Math.min(opens, end) - SPILL_MIN));
      to = Math.max(to, closes === null ? end : Math.min(end, Math.max(closes, start) + SPILL_MIN));
    }
  if (to <= from) return { from: 9 * 60, to: 18 * 60 };
  from = Math.max(0, Math.floor(from / SLOT_MIN) * SLOT_MIN);
  to = Math.min(DAY_MIN, Math.ceil(to / SLOT_MIN) * SLOT_MIN);
  return { from, to };
}

export const slotsIn = (span: Span) => (span.to - span.from) / SLOT_MIN;

export const percentAt = (span: Span, minutes: number) =>
  ((Math.min(span.to, Math.max(span.from, minutes)) - span.from) / (span.to - span.from)) * 100;

export type Placed = {
  item: BoardItem;
  lane: number;
  left: number;
  width: number;
  overrun: number | null;
  // the card carries on past the edge of the day shown
  cut: { start: boolean; end: boolean };
};

// overlapping work on one Bay goes into separate lanes so nothing hides behind anything else
export function placeItems(date: string, span: Span, items: BoardItem[]): { placed: Placed[]; lanes: number } {
  const laneEnds: number[] = [];
  const placed = [...items].sort(byStart).map((item) => {
    const start = minutesInto(date, item.start);
    const end = minutesInto(date, item.end);
    let lane = laneEnds.findIndex((e) => e <= start);
    if (lane === -1) lane = laneEnds.push(end) - 1;
    else laneEnds[lane] = end;
    const left = percentAt(span, start);
    const width = Math.max(percentAt(span, end) - left, 0);
    const bookedEnd = overrunFrom(item);
    let overrun: number | null = null;
    // the share of the card past where it was booked to end
    if (bookedEnd !== null && width > 0)
      overrun = ((percentAt(span, end) - percentAt(span, minutesInto(date, bookedEnd))) / width) * 100;
    else if (bookedEnd !== null) overrun = 0;
    return { item, lane, left, width, overrun, cut: { start: start < span.from, end: end > span.to } };
  });
  return { placed, lanes: Math.max(1, laneEnds.length) };
}

export const keyOf = { bay: (id: string) => `bay:${id}`, item: (id: string) => `item:${id}` };

export type FocusRow = { key: string; items: { key: string; start: number }[] };

export function focusRows(board: Board): FocusRow[] {
  return board.bays.map((b) => ({
    key: keyOf.bay(b.id),
    items: [...b.items].sort(byStart).map((i) => ({ key: keyOf.item(i.id), start: Date.parse(i.start) })),
  }));
}

// where an arrow, Home or End takes focus from `from`; null when the key isn't ours
export function moveFocus(rows: FocusRow[], from: string, key: string): string | null {
  const r = rows.findIndex((row) => row.key === from || row.items.some((i) => i.key === from));
  if (r === -1) return null;
  const row = rows[r]!;
  // column 0 is the Bay itself
  const cells = [row.key, ...row.items.map((i) => i.key)];
  const c = cells.indexOf(from);

  if (key === "ArrowRight") return cells[Math.min(c + 1, cells.length - 1)]!;
  if (key === "ArrowLeft") return cells[Math.max(c - 1, 0)]!;
  if (key === "Home") return cells[0]!;
  if (key === "End") return cells[cells.length - 1]!;
  if (key !== "ArrowDown" && key !== "ArrowUp") return null;

  const target = rows[Math.min(Math.max(r + (key === "ArrowDown" ? 1 : -1), 0), rows.length - 1)]!;
  if (target === row) return from;
  if (c === 0 || target.items.length === 0) return target.key;
  const start = row.items[c - 1]!.start;
  const nearest = target.items.reduce((best, i) =>
    Math.abs(i.start - start) < Math.abs(best.start - start) ? i : best,
  );
  return nearest.key;
}

export const isToday = (board: Board) => mytDay(board.now) === board.date;

type CheckInFor = { job: string } | { branchId: string; plate: string | null; phone?: string | null };

// Check-in opened on one car: its Job to finish, or its Booking found by plate, or by phone when it has none
export function checkInPath(car: CheckInFor) {
  const q = new URLSearchParams();
  if ("job" in car) q.set("job", car.job);
  else {
    if (car.plate) q.set("plate", car.plate);
    else if (car.phone) q.set("phone", car.phone);
    q.set("branch", car.branchId);
  }
  return `/check-in?${q}`;
}

// a time on the board's day, written the way the server writes a start
export const startAt = (date: string, minutes: number) => fromMytInput(toMytInput(isoAt(date, minutes)));

export function openStarts(board: Board): string[] {
  if (!board.hours) return [];
  const starts: string[] = [];
  for (let m = clockMinutes(board.hours.opensAt); m < clockMinutes(board.hours.closesAt); m += SLOT_MIN)
    starts.push(startAt(board.date, m));
  return starts;
}

// the half hours a drag can land on, as minutes into the day
export const slotStarts = (span: Span) => Array.from({ length: slotsIn(span) }, (_, i) => span.from + i * SLOT_MIN);

type BayType = BoardBay["type"];
const WEIGHT: Record<BayType, number> = { wash: 0, general: 1, film: 2 };

// a heavier Bay takes lighter work, never the other way round
export const suits = (bay: BayType, need: BayType) => WEIGHT[bay] >= WEIGHT[need];

// a no-show gave its Bay time back
const holdsBay = (i: BoardItem) => i.status !== "no_show";

export type MoveProblem = "unsuitable" | "past" | "late" | "busy";

// why a Booking can't start there, as far as the board can see; the server still has the last word
export function moveProblem(board: Board, bay: BoardBay, item: BoardItem, start: string): MoveProblem | null {
  if (item.kind === "booking" && !suits(bay.type, item.bayType)) return "unsuitable";
  const from = Date.parse(start);
  const length = Date.parse(item.end) - Date.parse(item.start);
  const until = from + length;
  if (from < Date.parse(board.now)) return "past";
  if (board.hours) {
    const at = (hhmm: string) => Date.parse(isoAt(board.date, clockMinutes(hhmm)));
    const [opens, closes] = [at(board.hours.opensAt), at(board.hours.closesAt)];
    if (from >= closes || (length <= closes - opens && until > closes)) return "late";
  }
  const taken = bay.items.some(
    (i) => i.id !== item.id && holdsBay(i) && Date.parse(i.start) < until && Date.parse(i.end) > from,
  );
  return taken ? "busy" : null;
}

// how a Bay stands right now: busy until a time, or free until its next work (null when nothing follows)
export function bayNow(board: Board, bay: BoardBay): { free: boolean; until: string | null } {
  const now = Date.parse(board.now);
  let busyUntil: string | null = null;
  for (const i of bay.items.filter((i) => holdsBay(i) && Date.parse(i.end) > now).sort(byStart)) {
    if (Date.parse(i.start) > (busyUntil ? Date.parse(busyUntil) : now)) {
      return busyUntil ? { free: false, until: busyUntil } : { free: true, until: i.start };
    }
    if (!busyUntil || Date.parse(i.end) > Date.parse(busyUntil)) busyUntil = i.end;
  }
  return busyUntil ? { free: false, until: busyUntil } : { free: true, until: null };
}

const plain = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

// the day's work whose plate has these letters in it, spaces or not
export function findPlate(board: Board, typed: string) {
  const wanted = plain(typed);
  if (wanted.length < 2) return [];
  return board.bays
    .flatMap((bay) => bay.items.map((item) => ({ bay, item })))
    .filter(({ item }) => plain(item.vehicle.plate ?? "").includes(wanted))
    .sort((a, b) => byStart(a.item, b.item));
}
