"use client";

import { useId } from "react";
import { Button } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { useBoardActions } from "@/components/board/actions";
import type { Board } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { useVehicleLabel } from "@/lib/labels";

// Bookings an overrun couldn't move, with the server's one-click way out when it has one
export function Clashes({ board }: { board: Board }) {
  const t = useTranslations("board.actions");
  const vehicleLabel = useVehicleLabel();
  const locale = useLocale();
  const actions = useBoardActions();
  const headingId = useId();
  const clashed = board.bays.flatMap((bay) =>
    bay.items.flatMap((item) => (item.kind === "booking" && item.clash ? [{ bay, item }] : [])),
  );
  if (clashed.length === 0) return null;
  const codeOf = (id: string) => board.bays.find((b) => b.id === id)?.code ?? "";

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-md border border-danger/50 bg-danger-soft px-3 py-2 text-sm text-danger-soft-foreground"
    >
      <h2 id={headingId} className="font-semibold">
        {t("clashesTitle")}
      </h2>
      <ul className="flex flex-col gap-2">
        {clashed.map(({ bay, item }) => {
          const label = vehicleLabel(item.vehicle);
          const to = item.kind === "booking" ? item.suggestedMove : null;
          return (
            <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-0 flex-1 break-words">
                {t("clashWith", { vehicle: label, bay: bay.code })} {to ? null : t("nowhereYet")}
              </span>
              {to && actions && (
                <Button
                  size="sm"
                  variant="danger"
                  isDisabled={actions.busy}
                  onPress={() => actions.move({ bookingId: item.id, label, bayId: to.bayId, start: to.start })}
                >
                  {t("moveTo", { bay: codeOf(to.bayId), time: formatMyt(to.start, locale, "time") })}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
