"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";
import { Chip, Drawer, Skeleton } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { ActionNotice, BoardActionsProvider, useBoardActions } from "@/components/board/actions";
import { Clashes } from "@/components/board/clashes";
import { DragProvider, DropSlots, useBookingDrag } from "@/components/board/drag";
import { QueueCard } from "@/components/board/queue-card";
import { SheetActions, SheetContext } from "@/components/board/sheet-actions";
import { EmptyState } from "@/components/states";
import {
  focusRows,
  isoAt,
  isToday,
  keyOf,
  minutesInto,
  moveFocus,
  overrunFrom,
  percentAt,
  placeItems,
  slotsIn,
  visibleSpan,
} from "@/lib/board";
import type { Board, BoardBay, BoardItem, Placed, Span } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { useVehicleLabel } from "@/lib/labels";

const LANE_PX = 48;
const ROW_PAD_PX = 6;
const BAY_COL_PX = 88;

const clock = (iso: string, locale: string) => formatMyt(iso, locale, "time");

const ITEM_STYLE: Record<BoardItem["status"], string> = {
  tentative: "border-dashed border-field-border bg-surface text-foreground",
  confirmed: "border-field-border bg-surface-secondary text-foreground",
  no_show: "border-danger/40 bg-danger-soft text-danger-soft-foreground",
  checked_in: "border-foreground bg-default text-default-foreground",
  in_progress: "border-transparent bg-accent text-accent-foreground",
  qc: "border-transparent bg-warning-soft text-warning-soft-foreground",
  ready: "border-transparent bg-success-soft text-success-soft-foreground",
  collected: "border-transparent bg-surface-tertiary text-muted",
};

const WORDED = ["checked_in", "qc", "ready", "collected", "no_show"] as const;
const isWorded = (s: BoardItem["status"]): s is (typeof WORDED)[number] => (WORDED as readonly string[]).includes(s);

const NARROW_MS = 30 * 60_000;

const HATCH =
  "repeating-linear-gradient(135deg, color-mix(in oklab, var(--danger) 60%, transparent) 0 4px, transparent 4px 8px)";

const INACTIVE_HATCH =
  "repeating-linear-gradient(45deg, color-mix(in oklab, var(--muted) 14%, transparent) 0 6px, transparent 6px 12px)";

// stale: the last poll failed, so this is the answer from before
type BayBoardProps = { board: Board; stale: boolean; branchId: string; viewer: string | null };

export function BayBoard({ board, stale, branchId, viewer }: BayBoardProps) {
  const t = useTranslations("board");
  const empty = board.bays.every((b) => b.items.length === 0);

  if (board.bays.length === 0) return <EmptyState title={t("noBays")} body={t("noBaysBody")} />;
  if (!board.hours && empty) return <EmptyState title={t("closed")} body={t("closedBody")} />;

  return (
    <SheetContext value={{ branchId, viewer }}>
      <BoardActionsProvider board={board}>
        <DragProvider>
          <div className="flex min-w-0 flex-col gap-3">
            <BoardBody board={board} stale={stale} empty={empty} />
          </div>
        </DragProvider>
      </BoardActionsProvider>
    </SheetContext>
  );
}

function BoardBody({ board, stale, empty }: { board: Board; stale: boolean; empty: boolean }) {
  const t = useTranslations("board");
  return (
    <>
      {stale && (
        <p role="status" className="text-sm text-danger">
          {t("stale")}
        </p>
      )}
      {!board.hours && (
        <div role="status" className="rounded-md border border-border bg-surface-secondary px-3 py-2 text-sm">
          <p className="font-semibold">{t("closed")}</p>
          <p className="text-muted">{t("closedWithWork")}</p>
        </div>
      )}
      {empty && (
        <p role="status" className="text-sm text-muted">
          {t("emptyDay")}
        </p>
      )}
      <ActionNotice />
      <Clashes board={board} />
      <Timeline board={board} />
      {isToday(board) && <QueueCard board={board} />}
    </>
  );
}

function Timeline({ board }: { board: Board }) {
  const t = useTranslations("board");
  const locale = useLocale();
  const hintId = useId();
  const keys = useFinePointer();
  const span = visibleSpan(board);
  const slots = slotsIn(span);
  const nowAt = minutesInto(board.date, board.now);
  const nowShown = nowAt >= span.from && nowAt <= span.to;
  const hours = Array.from({ length: Math.floor(slots / 2) + 1 }, (_, i) => span.from + i * 60).filter(
    (m) => m <= span.to,
  );

  const [openId, setOpenId] = useState<string | null>(null);
  // looked up in each poll's answer, so the sheet follows the server and closes if the work goes
  const opened = openId ? findItem(board, openId) : null;

  const rows = focusRows(board);
  const [active, setActive] = useState<string | null>(null);
  const nodes = useRef(new Map<string, HTMLElement>());
  const present = rows.some((r) => r.key === active || r.items.some((i) => i.key === active));
  const stop = active && present ? active : rows[0]?.key;
  const focusable: Focusable = (key) => ({
    "data-key": key,
    tabIndex: key === stop ? 0 : -1,
    onFocus: () => setActive(key),
    ref: (el: HTMLElement | null) => {
      if (el) nodes.current.set(key, el);
      else nodes.current.delete(key);
    },
  });
  const grid: Grid = { board, span, slots, focusable, onOpen: setOpenId };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = (e.target as HTMLElement).closest("[data-key]")?.getAttribute("data-key");
    const to = from ? moveFocus(rows, from, e.key) : null;
    if (!to) return;
    e.preventDefault();
    setActive(to);
    nodes.current.get(to)?.focus();
  };

  // on a narrow screen the day opens at the now-line, once, so polling never yanks it back
  const scroller = useRef<HTMLDivElement>(null);
  const opensAtNow = useRef(false);
  const nowPercent = nowShown ? percentAt(span, nowAt) : null;
  useEffect(() => {
    const el = scroller.current;
    if (!el || opensAtNow.current || nowPercent === null) return;
    opensAtNow.current = true;
    if (el.scrollWidth <= el.clientWidth) return;
    const track = el.scrollWidth - BAY_COL_PX;
    el.scrollLeft = Math.max(0, (track * nowPercent) / 100 - el.clientWidth / 3);
  }, [nowPercent]);

  return (
    <>
      {(nowShown || keys) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
          {nowShown && (
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block h-3 w-0.5 bg-danger" />
              {t("now", { time: clock(board.now, locale) })}
            </span>
          )}
          {keys && <span id={hintId}>{t("keyboardHint")}</span>}
        </div>
      )}
      {/* the timeline scrolls sideways inside its own box, never the page */}
      <div
        ref={scroller}
        className="relative max-w-full overflow-x-auto overscroll-x-contain rounded-[var(--radius)] border border-border bg-surface"
      >
        <div
          role="grid"
          aria-label={t("gridLabel")}
          {...(keys ? { "aria-describedby": hintId } : {})}
          aria-rowcount={board.bays.length}
          onKeyDown={onKeyDown}
          // wide enough on a phone for a plate in a half-hour Booking
          className="relative [--slot:3.5rem] md:[--slot:2.5rem]"
          style={{ minWidth: `calc(${BAY_COL_PX}px + ${slots} * var(--slot))` }}
        >
          <div aria-hidden className="flex border-b border-separator text-[11px] text-muted">
            <div className="sticky left-0 z-20 shrink-0 bg-surface" style={{ width: BAY_COL_PX }} />
            <div className="relative h-7 flex-1">
              {hours.map((m) => (
                <span
                  key={m}
                  className="absolute top-1.5 -translate-x-1/2 tabular-nums first:translate-x-0 last:-translate-x-full"
                  style={{ left: `${percentAt(span, m)}%` }}
                >
                  {clock(isoAt(board.date, m), locale)}
                </span>
              ))}
            </div>
          </div>
          {board.bays.map((b, i) => (
            <BayRow key={b.id} index={i} bay={b} grid={grid} />
          ))}
          {nowPercent !== null && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-danger"
              style={{ left: `calc(${BAY_COL_PX}px + (100% - ${BAY_COL_PX}px) * ${nowPercent / 100})` }}
            />
          )}
        </div>
      </div>
      <Legend />
      <DetailSheet board={board} opened={opened} onClose={() => setOpenId(null)} />
    </>
  );
}

const LEGEND_ORDER: BoardItem["status"][] = [
  "tentative",
  "confirmed",
  "checked_in",
  "in_progress",
  "qc",
  "ready",
  "collected",
  "no_show",
];

function Legend() {
  const t = useTranslations("board");
  return (
    <ul aria-label={t("legend")} className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {LEGEND_ORDER.map((s) => (
        <li key={s} className="flex items-center gap-1.5">
          <span aria-hidden className={`inline-block h-3 w-5 rounded-sm border ${ITEM_STYLE[s]}`} />
          {t(`status.${s}`)}
        </li>
      ))}
    </ul>
  );
}

const FINE_POINTER = "(any-pointer: fine)";

// no mouse or trackpad means a touch screen, where the arrow keys don't apply
function useFinePointer() {
  return useSyncExternalStore(
    (changed) => {
      if (typeof matchMedia !== "function") return () => {};
      const query = matchMedia(FINE_POINTER);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => typeof matchMedia !== "function" || matchMedia(FINE_POINTER).matches,
    () => true,
  );
}

type Focusable = (key: string) => {
  "data-key": string;
  tabIndex: number;
  onFocus: () => void;
  ref: (el: HTMLElement | null) => void;
};

type Grid = { board: Board; span: Span; slots: number; focusable: Focusable; onOpen: (id: string) => void };

type Opened = { bay: BoardBay; item: BoardItem };

function findItem(board: Board, id: string): Opened | null {
  for (const bay of board.bays) {
    const item = bay.items.find((i) => i.id === id);
    if (item) return { bay, item };
  }
  return null;
}

type SheetProps = { board: Board; opened: Opened | null; onClose: () => void };

function DetailSheet({ board, opened, onClose }: SheetProps) {
  const { view } = board;
  const t = useTranslations("board");
  const text = useItemText();
  if (!opened) return null;
  const { bay, item } = opened;
  const { kind, from, to, overrunPast, model, title } = text(item);

  const row = (label: string, value: string) => (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="text-xs text-muted sm:w-28 sm:shrink-0 sm:pt-0.5">{label}</dt>
      <dd className="text-sm break-words">{value}</dd>
    </div>
  );

  return (
    <Drawer.Backdrop isOpen onOpenChange={(open) => !open && onClose()}>
      <Drawer.Content placement="bottom">
        <Drawer.Dialog className="mx-auto w-full max-w-xl">
          <Drawer.CloseTrigger aria-label={t("close")} />
          <Drawer.Header className="flex flex-col items-start gap-2">
            <Drawer.Heading className="wg-display text-lg font-bold">{title}</Drawer.Heading>
            <div className="flex flex-wrap gap-1.5">
              <Chip size="sm" variant="soft">
                {t(`kind.${kind}`)}
              </Chip>
              <Chip size="sm" variant="soft" color={item.status === "no_show" ? "danger" : "default"}>
                {t(`status.${item.status}`)}
              </Chip>
              {item.clash && (
                <Chip size="sm" variant="soft" color="danger">
                  {t("clash")}
                </Chip>
              )}
            </div>
          </Drawer.Header>
          <Drawer.Body className="flex flex-col gap-3">
            {overrunPast && (
              <p className="rounded-md border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-soft-foreground">
                {t("overrun", { time: overrunPast })}
              </p>
            )}
            <dl className="flex flex-col gap-3 pb-2">
              {row(t("detail.bay"), bay.code)}
              {row(t("detail.time"), `${from}–${to}`)}
              {row(t("detail.customer"), item.customer.name)}
              {view === "full" && item.customer.phone !== null && row(t("detail.phone"), item.customer.phone)}
              {model && row(t("detail.vehicle"), model)}
              {item.vehicle.plate && row(t("detail.plate"), item.vehicle.plate)}
              {item.kind === "job" && item.detailer && row(t("detail.detailer"), item.detailer.name)}
            </dl>
            <SheetActions board={board} bay={bay} item={item} onDone={onClose} />
          </Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}

function BayRow({ index, bay, grid }: { index: number; bay: BoardBay; grid: Grid }) {
  const t = useTranslations("board");
  const { board, span, slots, focusable } = grid;
  const { placed, lanes } = placeItems(board.date, span, bay.items);
  const name = t(bay.active ? "bayName" : "bayNameInactive", { code: bay.code, type: t(`bayType.${bay.type}`) });
  // a faint line every 30 minutes
  const gridLines = `linear-gradient(to right, var(--separator) 1px, transparent 1px) 0 0 / ${100 / slots}% 100%`;
  return (
    <div role="row" aria-rowindex={index + 1} className="flex border-b border-separator">
      <div
        role="rowheader"
        aria-label={name}
        {...focusable(keyOf.bay(bay.id))}
        className="sticky left-0 z-20 flex shrink-0 flex-col items-start justify-center gap-0.5 border-r border-separator bg-surface px-3 focus-visible:outline-offset-[-2px]"
        style={{ width: BAY_COL_PX }}
      >
        <span className={`wg-display text-sm font-bold ${bay.active ? "" : "text-muted"}`}>{bay.code}</span>
        <span className="text-[11px] text-muted">{t(`bayType.${bay.type}`)}</span>
        {!bay.active && (
          <Chip size="sm" variant="soft" color="default">
            {t("inactive")}
          </Chip>
        )}
      </div>
      <div
        className="relative flex-1"
        style={{
          height: lanes * LANE_PX + ROW_PAD_PX * 2,
          background: bay.active ? gridLines : `${INACTIVE_HATCH}, ${gridLines}`,
        }}
      >
        {placed.map((p) => (
          <div
            key={p.item.id}
            role="gridcell"
            className="absolute px-px"
            style={{
              left: `${p.left}%`,
              width: `${p.width}%`,
              top: `${ROW_PAD_PX + p.lane * LANE_PX}px`,
              height: `${LANE_PX - 4}px`,
            }}
          >
            <ItemButton placed={p} grid={grid} />
          </div>
        ))}
        <DropSlots board={board} bay={bay} span={span} />
      </div>
    </div>
  );
}

// shaped like Bay rows with a few cards, never a lone spinner
export function BoardSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-2 rounded-[var(--radius)] bg-surface p-3">
      <Skeleton className="h-4 w-full max-w-md rounded-md" />
      {[30, 55, 20, 45].map((left, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-10 w-16 shrink-0 rounded-md" />
          <div className="relative h-10 flex-1">
            <Skeleton className="absolute inset-y-0 rounded-md" style={{ left: `${left / 3}%`, width: `${left}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function useItemText() {
  const t = useTranslations("board");
  const locale = useLocale();
  const vehicleLabel = useVehicleLabel();
  return (item: BoardItem) => {
    const kind = item.kind === "booking" ? "booking" : item.booking ? "job" : "walkIn";
    const { make, model: name, plate } = item.vehicle;
    const vehicle = vehicleLabel(item.vehicle);
    const model = [make, name].filter(Boolean).join(" ");
    const noVehicle = t("noVehicle");
    const title = [plate, model].filter(Boolean).join(" · ") || noVehicle;
    const short = plate ?? (model || noVehicle);
    const from = clock(item.start, locale);
    const to = clock(item.end, locale);
    const bookedEnd = overrunFrom(item);
    const overrunPast = bookedEnd ? clock(bookedEnd, locale) : null;
    const status = t(`status.${item.status}`);
    const label = [
      t("itemLabel", {
        kind: t(`kind.${kind}`),
        vehicle,
        customer: item.customer.name,
        from,
        to,
        status,
      }),
      overrunPast ? t("overrun", { time: overrunPast }) : null,
      item.clash ? t("clashLabel") : null,
    ]
      .filter(Boolean)
      .join(". ");
    return { kind, from, to, overrunPast, status, label, model, title, short, vehicle };
  };
}

function ItemButton({ placed, grid }: { placed: Placed; grid: Grid }) {
  const t = useTranslations("board");
  const text = useItemText();
  const { focusable, onOpen } = grid;
  const { item, overrun } = placed;
  const { from, to, label, short, vehicle } = text(item);
  const movable = !!useBoardActions() && item.kind === "booking" && item.status !== "no_show";
  const dragProps = useBookingDrag(item.id, vehicle, movable);
  // half an hour is too thin for more than the plate; the colour and the label say the rest
  const narrow = Date.parse(item.end) - Date.parse(item.start) <= NARROW_MS;
  const word = isWorded(item.status) ? t(`short.${item.status}`) : null;
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="dialog"
      {...dragProps}
      {...focusable(keyOf.item(item.id))}
      onClick={() => onOpen(item.id)}
      className={`relative flex h-full w-full flex-col overflow-hidden rounded-[calc(var(--radius)*0.66)] border py-1 text-left ${narrow ? "px-1" : "px-2"} ${ITEM_STYLE[item.status]} ${item.clash ? "border-danger ring-2 ring-danger ring-inset" : ""} ${movable ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      {narrow ? (
        <span className="text-xs leading-tight font-semibold break-words">{short}</span>
      ) : (
        <>
          <span className="wg-display truncate text-xs font-semibold">
            {word && <span className="font-sans font-bold uppercase">{word} · </span>}
            {item.clash && <span className="font-sans font-bold text-danger uppercase">{t("clash")} · </span>}
            {short}
          </span>
          <span className="truncate text-[11px] opacity-80">
            {item.customer.name} · {from}–{to}
          </span>
        </>
      )}
      {overrun !== null && (
        <span
          data-overrun
          aria-hidden
          className="absolute inset-y-0 right-0 border-l border-danger"
          style={{ width: `${overrun}%`, backgroundImage: HATCH }}
        />
      )}
    </button>
  );
}
