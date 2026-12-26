"use client";

import { useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";
import { Button, Chip, Drawer, Skeleton } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ActionNotice, BoardActionsProvider, useBoardActions } from "@/components/board/actions";
import { Clashes } from "@/components/board/clashes";
import { DragProvider, DropSlots, useBookingDrag } from "@/components/board/drag";
import { QueueCard } from "@/components/board/queue-card";
import { FindPlate } from "@/components/board/find-plate";
import { NextSteps, SheetActions, SheetContext } from "@/components/board/sheet-actions";
import { EmptyState } from "@/components/states";
import {
  focusRows,
  isoAt,
  isToday,
  keyOf,
  minutesInto,
  moveFocus,
  mytDay,
  overrunFrom,
  percentAt,
  placeItems,
  slotsIn,
  visibleSpan,
} from "@/lib/board";
import type { Board, BoardBay, BoardItem, Placed, Span } from "@/lib/board";
import { localName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatRm, intlLocale } from "@/lib/format";
import { useVehicleLabel } from "@/lib/labels";
import { ITEM_STYLE, StatusGlyph } from "@/components/board/status";
import { ProblemMark, ProblemTag } from "@/components/jobs/problem-tag";

const LANE_PX = 48;
const ROW_PAD_PX = 6;
const BAY_COL_PX = 88;

const clock = (iso: string, locale: string) => formatMyt(iso, locale, "time");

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
  const router = useRouter();
  const { branchId } = useContext(SheetContext);
  const canAct = !!useBoardActions();
  const shortcuts: Record<string, string> = canAct
    ? { c: `/check-in?branch=${branchId}`, n: `/bookings/new?branch=${branchId}`, t: `/board?branch=${branchId}` }
    : {};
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

  const [keyOpen, setKeyOpen] = useState(false);
  const keyId = useId();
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
  // single letters only work with the focus on the board, so they never clash with typing or a screen reader
  const finder = useRef<HTMLInputElement>(null);
  const shortcut = (key: string) => {
    if (key === "/") finder.current?.focus();
    else if (shortcuts[key]) router.push(shortcuts[key]);
    else return false;
    return true;
  };
  const grid: Grid = { board, span, slots, focusable, onOpen: setOpenId };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey && !e.altKey && shortcut(e.key.toLowerCase())) return e.preventDefault();
    const from = (e.target as HTMLElement).closest("[data-key]")?.getAttribute("data-key");
    const to = from ? moveFocus(rows, from, e.key) : null;
    if (!to) return;
    e.preventDefault();
    setActive(to);
    nodes.current.get(to)?.focus();
  };

  // on a narrow screen the day opens at the now-line, once, so polling never yanks it back
  const scroller = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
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
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <FindPlate board={board} inputRef={finder} onOpen={setOpenId} />
          <Button
            variant="ghost"
            className="shrink-0 md:hidden"
            aria-expanded={keyOpen}
            aria-controls={keyId}
            onPress={() => setKeyOpen((open) => !open)}
          >
            {t("legend")}
            <Chevron open={keyOpen} />
          </Button>
        </div>
        {(nowShown || keys) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
            {nowShown && (
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="inline-block h-3 w-0.5 bg-danger" />
                {t("now", { time: clock(board.now, locale) })}
              </span>
            )}
            {keys && (
              <span id={hintId}>{canAct ? `${t("keyboardHint")} ${t("shortcutHint")}` : t("keyboardHint")}</span>
            )}
          </div>
        )}
        {/* always there on a wide screen; a phone keeps the rows in view and opens it when asked */}
        <Legend id={keyId} className={keyOpen ? "flex" : "hidden md:flex"} />
      </div>
      {/* the timeline scrolls sideways inside its own box, never the page */}
      <div
        ref={scroller}
        onScroll={(e) => setScrolled(e.currentTarget.scrollLeft > 0)}
        className="relative max-w-full overflow-x-auto overscroll-x-contain rounded-[var(--radius)] border border-border bg-surface"
      >
        <div
          role="grid"
          aria-label={t("gridLabel")}
          {...(keys ? { "aria-describedby": hintId } : {})}
          aria-rowcount={board.bays.length}
          onKeyDown={onKeyDown}
          // wide enough on a phone for a plate in a half-hour Booking
          className="relative [--slot:3.5rem] md:[--slot:2.75rem]"
          style={{ minWidth: `calc(${BAY_COL_PX}px + ${slots} * var(--slot))` }}
        >
          <div aria-hidden className="flex border-b border-separator text-xs text-muted">
            <div
              // fades the hour labels sliding under it, once there are any
              className={`sticky left-0 z-20 shrink-0 bg-surface ${scrolled ? "after:absolute after:inset-y-0 after:left-full after:w-6 after:bg-linear-to-r after:from-surface after:to-transparent after:content-['']" : ""}`}
              style={{ width: BAY_COL_PX }}
            />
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
      <DetailSheet board={board} opened={opened} onClose={() => setOpenId(null)} />
    </>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={open ? "rotate-180" : ""}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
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

function Legend({ id, className }: { id: string; className: string }) {
  const t = useTranslations("board");
  return (
    <ul id={id} aria-label={t("legend")} className={`flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted ${className}`}>
      {LEGEND_ORDER.map((s) => (
        <li key={s} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={`inline-flex h-4 w-6 items-center justify-center rounded-sm border ${ITEM_STYLE[s]}`}
          >
            <StatusGlyph status={s} />
          </span>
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
  const locale = useLocale();
  const text = useItemText();
  if (!opened) return null;
  const { bay, item } = opened;
  const { kind, from, to, overrunPast, title } = text(item, board.date);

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
          <Drawer.Header className="flex flex-col items-start gap-2 pe-8">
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
              {item.kind === "job" && item.openProblem && <ProblemTag />}
            </div>
          </Drawer.Header>
          <Drawer.Body className="flex flex-col gap-3">
            {overrunPast && (
              <p className="rounded-md border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-soft-foreground">
                {t("overrun", { time: overrunPast })}
              </p>
            )}
            <NextSteps item={item} />
            <dl className="flex flex-col gap-3 pb-2">
              {row(t("detail.bay"), bay.code)}
              {row(t("detail.time"), `${from}–${to}`)}
              {row(t("detail.customer"), item.customer.name)}
              {view === "full" && item.customer.phone !== null && row(t("detail.phone"), item.customer.phone)}
              {item.services.length > 0 &&
                row(
                  t("detail.services"),
                  new Intl.ListFormat(intlLocale(locale)).format(item.services.map((n) => localName(n, locale))),
                )}
              {item.totalSen !== null && item.totalSen > 0 && row(t("detail.total"), formatRm(item.totalSen, locale))}
              {item.kind === "job" && item.detailer && row(t("detail.detailer"), item.detailer.name)}
            </dl>
            <SheetActions board={board} bay={bay} item={item} onDone={onClose} />
            {/* lists only get a masked number; the Customer's page has Call and WhatsApp */}
            {item.customer.id && (
              <Link
                href={`/customers/${item.customer.id}`}
                className={buttonVariants({ variant: "tertiary", size: "sm", className: "self-start" })}
              >
                {t("detail.openCustomer")}
              </Link>
            )}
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
        <span className="text-xs text-muted">{t(`bayType.${bay.type}`)}</span>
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
  // a time on another day, like work carried over from yesterday, says which day
  return (item: BoardItem, date: string) => {
    const timeOf = (iso: string) => formatMyt(iso, locale, mytDay(iso) === date ? "time" : "dayTime");
    const kind = item.kind === "booking" ? "booking" : item.booking ? "job" : "walkIn";
    const { make, model: name, plate } = item.vehicle;
    const vehicle = vehicleLabel(item.vehicle);
    const model = [make, name].filter(Boolean).join(" ");
    const noVehicle = t("noVehicle");
    const title = [plate, model].filter(Boolean).join(" · ") || noVehicle;
    const short = plate ?? (model || noVehicle);
    const from = timeOf(item.start);
    const to = timeOf(item.end);
    const bookedEnd = overrunFrom(item);
    const overrunPast = bookedEnd ? timeOf(bookedEnd) : null;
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
      item.kind === "job" && item.openProblem ? t("problemLabel") : null,
    ]
      .filter(Boolean)
      .join(". ");
    return { kind, from, to, overrunPast, status, label, model, title, short, vehicle };
  };
}

function ItemButton({ placed, grid }: { placed: Placed; grid: Grid }) {
  const t = useTranslations("board");
  const text = useItemText();
  const { board, focusable, onOpen } = grid;
  const { item, overrun, cut } = placed;
  const { from, to, label, short, vehicle } = text(item, board.date);
  const movable = !!useBoardActions() && item.kind === "booking" && item.status !== "no_show";
  // the part of a card before the day shown is out of reach
  const hiddenMin = Math.max(0, grid.span.from - minutesInto(board.date, item.start));
  const dragProps = useBookingDrag(item, vehicle, movable, hiddenMin);
  const mark = item.kind === "job" && item.openProblem && (
    <span className="rounded-full bg-danger text-danger-foreground">
      <ProblemMark />
    </span>
  );
  // half an hour is too thin for more than the plate and its status, which wrap at the spaces
  const narrow = Date.parse(item.end) - Date.parse(item.start) <= NARROW_MS;
  const word = isWorded(item.status) ? t(`short.${item.status}`) : null;
  // a side cut off by the edge of the day stays square and open
  const corners = `${cut.start ? "border-l-0" : "rounded-l-[calc(var(--radius)*0.66)]"} ${cut.end ? "border-r-0" : "rounded-r-[calc(var(--radius)*0.66)]"}`;
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="dialog"
      {...dragProps}
      {...focusable(keyOf.item(item.id))}
      onClick={() => onOpen(item.id)}
      className={`relative flex h-full w-full flex-col justify-center overflow-clip border text-left ${corners} ${narrow ? "px-0.5" : "px-1"} ${ITEM_STYLE[item.status]} ${item.clash ? "border-danger ring-2 ring-danger ring-inset" : ""} ${movable ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      {/* stays in view when the start of a long card scrolls under the Bay column */}
      <span className="sticky flex w-max max-w-full flex-col" style={{ left: BAY_COL_PX + (narrow ? 2 : 4) }}>
        {narrow ? (
          <span className="wg-display text-xs leading-3.5 font-semibold">
            {short} <span className="inline-block align-middle">{mark || <StatusGlyph status={item.status} />}</span>
          </span>
        ) : (
          <>
            {/* the plate has the line to itself on an hour's card, so it's never cut short */}
            <span className="flex items-center gap-1 text-[13px] leading-4 font-semibold whitespace-nowrap">
              <span className="wg-display shrink-0">{short}</span>
              {word && <span className="font-normal"> · {word}</span>}
              {item.clash && (
                <span className="rounded-sm bg-danger px-1 text-xs font-bold text-danger-foreground uppercase">
                  {t("clash")}
                </span>
              )}
            </span>
            <span className="flex items-center gap-1 text-xs leading-4">
              <StatusGlyph status={item.status} />
              {mark}
              <span className="truncate">
                {from}–{to} · {item.customer.name}
              </span>
            </span>
          </>
        )}
      </span>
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
