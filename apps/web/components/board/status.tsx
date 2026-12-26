import type { ReactNode } from "react";
import type { BoardItem } from "@/lib/board";

// a Booking can also end cancelled or released, which the board never shows
type Status = BoardItem["status"] | "cancelled" | "released";

// booked stays neutral, on site and being worked on are blue, then QC, ready and gone
export const ITEM_STYLE: Record<Status, string> = {
  tentative: "border-dashed border-field-border bg-surface text-foreground",
  confirmed: "border-booked-border bg-booked text-foreground",
  no_show: "border-danger/40 bg-danger-soft text-danger-soft-foreground",
  checked_in: "border-onsite-border bg-onsite text-onsite-foreground",
  in_progress: "border-transparent bg-working text-working-foreground",
  qc: "border-warning/50 bg-warning-soft text-warning-soft-foreground",
  ready: "border-success/50 bg-success-soft text-success-soft-foreground",
  collected: "border-transparent bg-surface-tertiary text-muted",
  cancelled: "border-danger/40 bg-danger-soft text-danger-soft-foreground",
  released: "border-transparent bg-surface-tertiary text-muted",
};

// so a status never rests on colour alone
const GLYPH: Record<Status, ReactNode> = {
  tentative: <circle cx="6" cy="6" r="4.25" strokeDasharray="2 1.8" />,
  confirmed: <circle cx="6" cy="6" r="4.25" />,
  checked_in: (
    <>
      <circle cx="6" cy="6" r="4.25" />
      <circle cx="6" cy="6" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  in_progress: (
    <>
      <circle cx="6" cy="6" r="4.25" />
      <path d="M6 1.75a4.25 4.25 0 0 1 0 8.5z" fill="currentColor" stroke="none" />
    </>
  ),
  qc: (
    <>
      <circle cx="5.25" cy="5.25" r="3.25" />
      <path d="M7.75 7.75 10.5 10.5" />
    </>
  ),
  ready: <path d="M2 6.25 4.75 9 10 3.25" />,
  collected: <path d="M2 6h7.5M6.75 3.25 9.5 6 6.75 8.75" />,
  no_show: (
    <>
      <circle cx="6" cy="6" r="4.25" />
      <path d="M3 9 9 3" />
    </>
  ),
  cancelled: <path d="M3 3l6 6M9 3 3 9" />,
  released: <path d="M2 6h8" />,
};

// the board's look for a status, as a small tag beside a title
export function StatusTag({ status, children }: { status: Status; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${ITEM_STYLE[status]}`}
    >
      <StatusGlyph status={status} />
      {children}
    </span>
  );
}

export function StatusGlyph({ status }: { status: Status }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 12 12"
      className="size-3 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {GLYPH[status]}
    </svg>
  );
}
