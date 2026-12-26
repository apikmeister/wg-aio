"use client";

import { createContext, useContext, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useDrag, useDrop } from "react-aria";
import type { DragItem, DropItem } from "react-aria";
import { useLocale } from "next-intl";
import { useBoardActions } from "@/components/board/actions";
import { isoAt, percentAt, slotStarts, startAt } from "@/lib/board";
import type { Board, BoardBay, Span } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";

const BOOKING_TYPE = "application/x-wg-booking";

type Dragging = { bookingId: string; label: string } | null;

const DragContext = createContext<{ dragging: Dragging; setDragging: (d: Dragging) => void }>({
  dragging: null,
  setDragging: () => {},
});

export function DragProvider({ children }: { children: ReactNode }) {
  const [dragging, setDragging] = useState<Dragging>(null);
  return <DragContext.Provider value={{ dragging, setDragging }}>{children}</DragContext.Provider>;
}

// a Booking card picks up with the mouse, or a long press on a phone; the sheet's Move form is the keyboard way
export function useBookingDrag(bookingId: string, label: string, enabled: boolean) {
  const { setDragging } = useContext(DragContext);
  const { dragProps } = useDrag({
    hasDragButton: true,
    isDisabled: !enabled,
    getItems: (): DragItem[] => [{ [BOOKING_TYPE]: bookingId }],
    getAllowedDropOperations: () => ["move"],
    // after the browser has its drag image, so the drop zones never cover the card mid-pickup
    onDragStart: () => void setTimeout(() => setDragging({ bookingId, label }), 0),
    onDragEnd: () => setDragging(null),
  });
  return enabled ? dragProps : {};
}

// half-hour drop zones laid over a Bay's row while a Booking is being dragged
export function DropSlots({ board, bay, span }: { board: Board; bay: BoardBay; span: Span }) {
  const { dragging } = useContext(DragContext);
  if (!dragging || !bay.active) return null;
  const starts = slotStarts(span);
  return (
    <div className="absolute inset-0 z-10">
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

type SlotProps = { board: Board; bay: BoardBay; minutes: number; left: number; width: number };

function DropSlot({ board, bay, minutes, left, width }: SlotProps) {
  const locale = useLocale();
  const actions = useBoardActions();
  const { dragging, setDragging } = useContext(DragContext);
  const ref = useRef<HTMLDivElement>(null);
  const { dropProps, isDropTarget } = useDrop({
    ref,
    getDropOperation: (types) => (types.has(BOOKING_TYPE) ? "move" : "cancel"),
    onDrop: async (e) => {
      const item = e.items.find(
        (i): i is Extract<DropItem, { kind: "text" }> => i.kind === "text" && i.types.has(BOOKING_TYPE),
      );
      if (!item || !actions) return;
      const bookingId = await item.getText(BOOKING_TYPE);
      const label = dragging?.bookingId === bookingId ? dragging.label : "";
      setDragging(null);
      actions.move({ bookingId, label, bayId: bay.id, start: startAt(board.date, minutes) }, { undoable: true });
    },
  });
  const time = formatMyt(isoAt(board.date, minutes), locale, "time");
  return (
    <div
      {...dropProps}
      ref={ref}
      aria-hidden
      data-drop={`${bay.code} ${time}`}
      className={`absolute inset-y-0 border-x border-transparent ${
        isDropTarget ? "rounded-sm border-accent bg-accent/25 outline-2 outline-accent" : "bg-accent/5"
      }`}
      style={{ left: `${left}%`, width: `${width}%` }}
    >
      {isDropTarget && (
        <span className="pointer-events-none absolute top-0.5 left-1 text-[11px] font-semibold text-foreground tabular-nums">
          {time}
        </span>
      )}
    </div>
  );
}
