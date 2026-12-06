import type { paths } from "@wg/contract/client";

export type Board = paths["/api/admin/board"]["get"]["responses"][200]["content"]["application/json"];
export type BoardBay = Board["bays"][number];
export type BoardItem = BoardBay["items"][number];

const DAY_MIN = 24 * 60;
const SLOT_MIN = 30;

// minutes from the board day's MYT midnight; display only
export const minutesInto = (date: string, iso: string) =>
  (Date.parse(iso) - Date.parse(`${date}T00:00:00+08:00`)) / 60_000;

const clockMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export type Span = { from: number; to: number };

// opening hours, widened to any work outside them and kept to the day, on the 30-minute grid
export function visibleSpan(board: Board): Span {
  let from = board.hours ? clockMinutes(board.hours.opensAt) : DAY_MIN;
  let to = board.hours ? clockMinutes(board.hours.closesAt) : 0;
  for (const b of board.bays)
    for (const i of b.items) {
      from = Math.min(from, minutesInto(board.date, i.start));
      to = Math.max(to, minutesInto(board.date, i.end));
    }
  if (to <= from) return { from: 9 * 60, to: 18 * 60 };
  from = Math.max(0, Math.floor(from / SLOT_MIN) * SLOT_MIN);
  to = Math.min(DAY_MIN, Math.ceil(to / SLOT_MIN) * SLOT_MIN);
  return { from, to };
}

export const slotsIn = (span: Span) => (span.to - span.from) / SLOT_MIN;

// where a moment sits across the span, as a percentage
export const percentAt = (span: Span, minutes: number) =>
  ((Math.min(span.to, Math.max(span.from, minutes)) - span.from) / (span.to - span.from)) * 100;

export type Placed = { item: BoardItem; lane: number; left: number; width: number; overrun: number | null };

// overlapping work on one Bay goes into separate lanes so nothing hides behind anything else
export function placeItems(date: string, span: Span, items: BoardItem[]): { placed: Placed[]; lanes: number } {
  const sorted = [...items].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const laneEnds: number[] = [];
  const placed = sorted.map((item) => {
    const start = minutesInto(date, item.start);
    const end = minutesInto(date, item.end);
    let lane = laneEnds.findIndex((e) => e <= start);
    if (lane === -1) lane = laneEnds.push(end) - 1;
    else laneEnds[lane] = end;
    const left = percentAt(span, start);
    const width = Math.max(percentAt(span, end) - left, 0);
    let overrun: number | null = null;
    if (item.kind === "job" && item.booking && Date.parse(item.end) > Date.parse(item.booking.end)) {
      const bookedEnd = minutesInto(date, item.booking.end);
      // share of the card past where it was booked to end
      overrun = width > 0 ? ((percentAt(span, end) - percentAt(span, bookedEnd)) / width) * 100 : 0;
    }
    return { item, lane, left, width, overrun };
  });
  return { placed, lanes: Math.max(1, laneEnds.length) };
}

// focus order: each Bay, then its work by start time
export const keyOf = { bay: (id: string) => `bay:${id}`, item: (id: string) => `item:${id}` };

export type FocusRow = { key: string; items: { key: string; start: number }[] };

export function focusRows(board: Board): FocusRow[] {
  return board.bays.map((b) => ({
    key: keyOf.bay(b.id),
    items: [...b.items]
      .sort((x, y) => Date.parse(x.start) - Date.parse(y.start))
      .map((i) => ({ key: keyOf.item(i.id), start: Date.parse(i.start) })),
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
