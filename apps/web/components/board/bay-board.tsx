"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Chip, Drawer, Skeleton } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { focusRows, keyOf, minutesInto, moveFocus, percentAt, placeItems, slotsIn, visibleSpan } from "@/lib/board";
import type { Board, BoardBay, BoardItem, Placed, Span } from "@/lib/board";

const POLL_MS = 3000;
const LANE_PX = 48;
const ROW_PAD_PX = 6;
const BAY_COL_PX = 88;
const SLOT_PX = 40;

const formatTime = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));

const ITEM_STYLE: Record<BoardItem["status"], string> = {
  tentative: "border-dashed border-border bg-surface text-foreground",
  confirmed: "border-border bg-surface-secondary text-foreground",
  no_show: "border-danger/40 bg-danger-soft text-danger-soft-foreground",
  checked_in: "border-border bg-default text-default-foreground",
  in_progress: "border-transparent bg-accent text-accent-foreground",
  qc: "border-transparent bg-warning-soft text-warning-soft-foreground",
  ready: "border-transparent bg-success-soft text-success-soft-foreground",
  collected: "border-border bg-surface-tertiary text-muted",
};

const HATCH =
  "repeating-linear-gradient(135deg, color-mix(in oklab, var(--danger) 60%, transparent) 0 4px, transparent 4px 8px)";

const INACTIVE_HATCH =
  "repeating-linear-gradient(45deg, color-mix(in oklab, var(--muted) 14%, transparent) 0 6px, transparent 6px 12px)";

type Props = { branchId: string; date: string };

export function BayBoard({ branchId, date }: Props) {
  const t = useTranslations("board");
  const query = useQuery({
    queryKey: ["board", branchId, date],
    queryFn: () => dataOrThrow(api.GET("/api/admin/board", { params: { query: { branchId, date } } })),
    refetchInterval: POLL_MS,
  });

  if (query.isPending) return <BoardSkeleton label={t("loading")} />;
  if (!query.data) return <ProblemState error={query.error} onRetry={() => void query.refetch()} />;
  const board = query.data;
  const empty = board.bays.every((b) => b.items.length === 0);

  if (board.bays.length === 0) return <EmptyState title={t("noBays")} body={t("noBaysBody")} />;
  if (!board.hours && empty) return <EmptyState title={t("closed")} body={t("closedBody")} />;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {query.isError && (
        <p role="status" className="text-sm text-danger">
          {t("stale")}
        </p>
      )}
      {empty && (
        <p role="status" className="text-sm text-muted">
          {t("emptyDay")}
        </p>
      )}
      <Timeline board={board} />
    </div>
  );
}

function Timeline({ board }: { board: Board }) {
  const t = useTranslations("board");
  const locale = useLocale();
  const hintId = useId();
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
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        {nowShown && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block h-3 w-0.5 bg-danger" />
            {t("now", { time: formatTime(board.now, locale) })}
          </span>
        )}
        <span id={hintId}>{t("keyboardHint")}</span>
      </div>
      {/* the timeline scrolls sideways inside its own box, never the page */}
      <div
        ref={scroller}
        className="relative max-w-full overflow-x-auto overscroll-x-contain rounded-[var(--radius)] border border-border bg-surface"
      >
        <div
          role="grid"
          aria-label={t("gridLabel")}
          aria-describedby={hintId}
          aria-rowcount={board.bays.length}
          onKeyDown={onKeyDown}
          className="relative"
          style={{ minWidth: BAY_COL_PX + slots * SLOT_PX }}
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
                  {clockLabel(m)}
                </span>
              ))}
            </div>
          </div>
          {board.bays.map((b, i) => (
            <BayRow
              key={b.id}
              index={i}
              board={board}
              bay={b}
              span={span}
              slots={slots}
              focusable={focusable}
              onOpen={setOpenId}
            />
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
      <DetailSheet opened={opened} onClose={() => setOpenId(null)} />
    </>
  );
}

type Focusable = (key: string) => {
  "data-key": string;
  tabIndex: number;
  onFocus: () => void;
  ref: (el: HTMLElement | null) => void;
};

function findItem(board: Board, id: string) {
  for (const bay of board.bays) {
    const item = bay.items.find((i) => i.id === id);
    if (item) return { bay, item };
  }
  return null;
}

function DetailSheet({ opened, onClose }: { opened: { bay: BoardBay; item: BoardItem } | null; onClose: () => void }) {
  const t = useTranslations("board");
  const text = useItemText();
  if (!opened) return null;
  const { bay, item } = opened;
  const { kind, from, to, overrunPast } = text(item);
  const model = [item.vehicle.make, item.vehicle.model].filter(Boolean).join(" ");
  const title = [item.vehicle.plate, model].filter(Boolean).join(" · ") || t("noVehicle");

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
              {item.customer.phone !== null && row(t("detail.phone"), item.customer.phone)}
              {model && row(t("detail.vehicle"), model)}
              {item.vehicle.plate && row(t("detail.plate"), item.vehicle.plate)}
            </dl>
          </Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}

const clockLabel = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

type RowProps = {
  index: number;
  board: Board;
  bay: BoardBay;
  span: Span;
  slots: number;
  focusable: Focusable;
  onOpen: (id: string) => void;
};

function BayRow({ index, board, bay, span, slots, focusable, onOpen }: RowProps) {
  const t = useTranslations("board");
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
            <ItemButton placed={p} focusable={focusable} onOpen={onOpen} />
          </div>
        ))}
      </div>
    </div>
  );
}

// shaped like Bay rows with a few cards, never a lone spinner
function BoardSkeleton({ label }: { label: string }) {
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
  return (item: BoardItem) => {
    const kind = item.kind === "booking" ? "booking" : item.booking ? "job" : "walkIn";
    const vehicle = [item.vehicle.make, item.vehicle.model, item.vehicle.plate].filter(Boolean).join(" ");
    const from = formatTime(item.start, locale);
    const to = formatTime(item.end, locale);
    const overrunPast =
      item.kind === "job" && item.booking && Date.parse(item.end) > Date.parse(item.booking.end)
        ? formatTime(item.booking.end, locale)
        : null;
    const status = t(`status.${item.status}`);
    const label = [
      t("itemLabel", {
        kind: t(`kind.${kind}`),
        vehicle: vehicle || t("noVehicle"),
        customer: item.customer.name,
        from,
        to,
        status,
      }),
      overrunPast ? t("overrun", { time: overrunPast }) : null,
    ]
      .filter(Boolean)
      .join(". ");
    return { kind, from, to, overrunPast, status, label };
  };
}

type ItemProps = { placed: Placed; focusable: Focusable; onOpen: (id: string) => void };

function ItemButton({ placed, focusable, onOpen }: ItemProps) {
  const text = useItemText();
  const { item, overrun } = placed;
  const { from, to, label, status } = text(item);
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="dialog"
      {...focusable(keyOf.item(item.id))}
      onClick={() => onOpen(item.id)}
      className={`relative flex h-full w-full flex-col overflow-hidden rounded-[calc(var(--radius)*0.66)] border px-2 py-1 text-left ${ITEM_STYLE[item.status]}`}
    >
      <span className="wg-display truncate text-xs font-semibold">
        {item.status === "no_show" && <span className="font-sans font-bold uppercase">{status} · </span>}
        {item.vehicle.plate ?? item.vehicle.model ?? "—"}
      </span>
      <span className="truncate text-[11px] opacity-80">
        {item.customer.name} · {from}–{to}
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
