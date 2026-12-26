"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import { Plate } from "@/components/plate";
import { api, dataOrThrow } from "@/lib/api/browser";
import { byStart, mytDay } from "@/lib/board";
import type { Board, BoardItem } from "@/lib/board";
import { localName, vehicleName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";

export type Arrival = Extract<BoardItem, { kind: "booking" }>;

// a confirmed Booking still on the board as a Booking hasn't been checked in yet
export const arrivalsOn = (board: Board): Arrival[] =>
  board.bays
    .flatMap((b) => b.items)
    .filter((i): i is Arrival => i.kind === "booking" && i.status === "confirmed")
    .sort(byStart);

// today's board on the Demo Clock: who's still to come, and the Walk-in Queue
export function useTodayBoard(branchId: string, refreshMs?: number) {
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });
  const today = clock.data ? mytDay(clock.data.now) : null;
  return useQuery({
    queryKey: ["board", branchId, today],
    enabled: today !== null,
    ...(refreshMs ? { refetchInterval: refreshMs } : {}),
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/board", { params: { query: { branchId, date: today! } } })) as Promise<Board>,
  });
}

// one car due in: the time and plate to spot it by, then who and what for
export function ArrivalCard({ arrival }: { arrival: Arrival }) {
  const locale = useLocale();
  const model = vehicleName({ ...arrival.vehicle, plate: null });
  const services = arrival.services.map((s) => localName(s, locale)).join(", ");
  return (
    <span className="flex min-w-0 items-start gap-3 text-start">
      <span className="w-12 shrink-0 pt-0.5 font-semibold tabular-nums">
        {formatMyt(arrival.start, locale, "time")}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          {arrival.vehicle.plate && <Plate size="full">{arrival.vehicle.plate}</Plate>}
          {model && <span className="font-medium break-words">{model}</span>}
        </span>
        <span className="text-sm break-words text-muted">
          {[arrival.customer.name, services].filter(Boolean).join(" · ")}
        </span>
      </span>
    </span>
  );
}

export const ARRIVAL_ROW =
  "flex w-full rounded-[var(--radius)] border border-border bg-surface px-3 py-2.5 hover:bg-default focus-visible:outline-2 focus-visible:outline-focus";
