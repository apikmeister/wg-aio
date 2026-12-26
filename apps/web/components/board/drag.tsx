"use client";

import { createContext, useContext, useRef, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import { useDrag, useDrop } from "react-aria";
import type { DragItem, DropItem } from "react-aria";
import { useLocale, useTranslations } from "next-intl";
import { useBoardActions } from "@/components/board/actions";
import { isoAt, moveProblem, percentAt, slotStarts, startAt, suits } from "@/lib/board";
import type { Board, BoardBay, BoardItem, Span } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";

const BOOKING_TYPE = "application/x-wg-booking";

// before: how far into the Booking the card was picked up, in whole half hours
type Dragging = { item: BoardItem; label: string; before: number } | null;

const DragContext = createContext<{ dragging: Dragging; setDragging: (d: Dragging) => void }>({
  dragging: null,
  setDragging: () => {},
});

export function DragProvider({ children }: { children: ReactNode }) {
  const [dragging, setDragging] = useState<Dragging>(null);
  return <DragContext.Provider value={{ dragging, setDragging }}>{children}</DragContext.Provider>;
}

const SLOT = 30;
const lengthMin = (item: BoardItem) => (Date.parse(item.end) - Date.parse(item.start)) / 60_000;

// a Booking card picks up with the mouse, or a long press on a phone; the sheet's Move form is the keyboard way
export function useBookingDrag(item: BoardItem, label: string, enabled: boolean, hiddenMin: number) {
  // where on the card it was picked up, from 0 at its left edge to 1
  const grab = useRef(0);
  const { setDragging } = useContext(DragContext);
  const { dragProps } = useDrag({
    hasDragButton: true,
    isDisabled: !enabled,
    getItems: (): DragItem[] => [{ [BOOKING_TYPE]: item.id }],
    getAllowedDropOperations: () => ["move"],
    // after the browser has its drag image, so the drop zones never cover the card mid-pickup
    onDragStart: () => {
      const grabbedAt = hiddenMin + grab.current * (lengthMin(item) - hiddenMin);
      setTimeout(() => setDragging({ item, label, before: Math.floor(grabbedAt / SLOT) * SLOT }), 0);
    },
    onDragEnd: () => setDragging(null),
  });
  if (!enabled) return {};
  return {
    ...dragProps,
    onDragStart: (e: DragEvent<HTMLButtonElement>) => {
      const { left, width } = e.currentTarget.getBoundingClientRect();
      grab.current = width > 0 ? Math.min(Math.max((e.clientX - left) / width, 0), 1) : 0;
      dragProps.onDragStart?.(e);
    },
  };
}

// half-hour drop zones laid over a Bay's row while a Booking is being dragged
export function DropSlots({ board, bay, span }: { board: Board; bay: BoardBay; span: Span }) {
  const { dragging } = useContext(DragContext);
  if (!dragging || !bay.active) return null;
  if (dragging.item.kind === "booking" && !suits(bay.type, dragging.item.bayType)) return <Unsuitable />;
  const starts = slotStarts(span);
  return (
    <div className="absolute inset-0 z-10 overflow-hidden">
      {starts.map((m) => (
        <DropSlot
          key={m}
          board={board}
          bay={bay}
          minutes={m}
          left={percentAt(span, m)}
          width={percentAt(span, m + 30) - percentAt(span, m)}
        />
      ))}
    </div>
  );
}

function Unsuitable() {
  const t = useTranslations("board.actions");
  return (
    <div data-no-drop className="absolute inset-0 z-10 flex items-center bg-background/75">
      <span className="sticky left-24 ms-2 rounded-sm border border-border bg-surface px-2 py-0.5 text-xs font-semibold">
        {t("problem.unsuitable")}
      </span>
    </div>
  );
}

type SlotProps = { board: Board; bay: BoardBay; minutes: number; left: number; width: number };

function DropSlot({ board, bay, minutes, left, width }: SlotProps) {
  const locale = useLocale();
  const t = useTranslations("board.actions");
  const actions = useBoardActions();
  const { dragging, setDragging } = useContext(DragContext);
  const ref = useRef<HTMLDivElement>(null);
  // the card's own left edge decides the start, not the pointer
  const startsAt = minutes - (dragging?.before ?? 0);
  const start = startAt(board.date, startsAt);
  const { dropProps, isDropTarget } = useDrop({
    ref,
    getDropOperation: (types) => (types.has(BOOKING_TYPE) ? "move" : "cancel"),
    onDrop: async (e) => {
      const item = e.items.find(
        (i): i is Extract<DropItem, { kind: "text" }> => i.kind === "text" && i.types.has(BOOKING_TYPE),
      );
      if (!item || !actions) return;
      const bookingId = await item.getText(BOOKING_TYPE);
      const label = dragging?.item.id === bookingId ? dragging.label : "";
      setDragging(null);
      actions.move({ bookingId, label, bayId: bay.id, start }, { undoable: true });
    },
  });
  if (!dragging) return null;
  const clock = (m: number) => formatMyt(isoAt(board.date, m), locale, "time");
  const problem = moveProblem(board, bay, dragging.item, start);
  const length = lengthMin(dragging.item);
  return (
    <div
      {...dropProps}
      ref={ref}
      aria-hidden
      data-drop={`${bay.code} ${clock(minutes)}`}
      className={`absolute inset-y-0 ${isDropTarget ? "z-1" : ""} ${problem ? "bg-background/60" : "bg-accent/10"}`}
      style={{ left: `${left}%`, width: `${width}%` }}
    >
      {isDropTarget && (
        <span
          className={`pointer-events-none absolute inset-y-0 overflow-hidden rounded-sm px-1 pt-0.5 text-xs font-semibold whitespace-nowrap text-foreground tabular-nums outline-2 -outline-offset-2 ${
            problem ? "bg-danger-soft outline-danger outline-dashed" : "bg-accent/40 outline-accent"
          }`}
          style={{ left: `${(-dragging.before / SLOT) * 100}%`, width: `${(length / SLOT) * 100}%` }}
        >
          {clock(startsAt)}–{clock(startsAt + length)}
          {problem && <span className="block">{t(`problem.${problem}`)}</span>}
        </span>
      )}
    </div>
  );
}
