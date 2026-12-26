"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Button, Drawer } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { useBoardActions } from "@/components/board/actions";
import { bayNow, suits } from "@/lib/board";
import type { Board, QueueEntry } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { useDuration, useVehicleLabel } from "@/lib/labels";

// in the server's order, with its estimated starts
export function QueueCard({ board, registerLink = true }: { board: Board; registerLink?: boolean }) {
  const t = useTranslations("board.queue");
  const tBoard = useTranslations("board");
  const locale = useLocale();
  const actions = useBoardActions();
  const duration = useDuration();
  const [pulling, setPulling] = useState<QueueEntry | null>(null);
  const headingId = useId();
  const vehicleLabel = useVehicleLabel();
  const name = (e: QueueEntry) => vehicleLabel(e.vehicle);

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={headingId} className="wg-display text-lg font-bold">
          {t("title")}
        </h2>
        {actions && registerLink && (
          <Link href="/walk-ins" className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {t("register")}
          </Link>
        )}
      </div>
      {board.queue.length === 0 ? (
        <p className="text-sm text-muted">{t("empty")}</p>
      ) : (
        <ol className="flex flex-col divide-y divide-separator">
          {board.queue.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 first:pt-0 last:pb-0">
              <span className="wg-display flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-secondary text-sm font-bold tabular-nums">
                {e.position}
              </span>
              <div className="flex min-w-0 flex-1 basis-48 flex-col">
                <span className="font-semibold break-words">{name(e)}</span>
                <span className="text-sm text-muted break-words">
                  {e.customer.name} ·{" "}
                  {t("needs", { type: tBoard(`bayType.${e.bayType}`), duration: duration(e.durationMin) })}
                </span>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-3">
                <span className="text-sm font-medium tabular-nums">
                  {e.estimatedStart
                    ? t("around", { time: formatMyt(e.estimatedStart, locale, "time") })
                    : t("noEstimate")}
                </span>
                {actions && (
                  <Button
                    size="sm"
                    variant="primary"
                    aria-label={t("pullLabel", { vehicle: name(e) })}
                    isDisabled={actions.busy}
                    onPress={() => setPulling(e)}
                  >
                    {t("pull")}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {actions && pulling && (
        <PullSheet
          board={board}
          entry={pulling}
          label={name(pulling)}
          onPick={(bayId) => {
            actions.pull({ entryId: pulling.id, label: name(pulling), ...(bayId ? { bayId } : {}) });
            setPulling(null);
          }}
          onClose={() => setPulling(null)}
        />
      )}
    </section>
  );
}

type PullProps = {
  board: Board;
  entry: QueueEntry;
  label: string;
  onPick: (bayId: string | null) => void;
  onClose: () => void;
};

function PullSheet({ board, entry, label, onPick, onClose }: PullProps) {
  const t = useTranslations("board.queue");
  const tBoard = useTranslations("board");
  const locale = useLocale();
  const active = board.bays.filter((b) => b.active);
  const suitable = active
    .filter((b) => suits(b.type, entry.bayType))
    .map((bay) => {
      const { free, until } = bayNow(board, bay);
      const minutes = until ? (Date.parse(until) - Date.parse(board.now)) / 60_000 : Infinity;
      const time = until ? formatMyt(until, locale, "time") : "";
      return {
        bay,
        fits: free && minutes >= entry.durationMin,
        says: !free ? t("busyUntil", { time }) : until ? t("freeUntil", { time }) : t("freeRest"),
      };
    })
    .sort((a, b) => Number(b.fits) - Number(a.fits));
  const unsuitable = active.filter((b) => !suits(b.type, entry.bayType));
  return (
    <Drawer.Backdrop isOpen onOpenChange={(open) => !open && onClose()}>
      <Drawer.Content placement="bottom">
        <Drawer.Dialog className="mx-auto w-full max-w-xl">
          <Drawer.CloseTrigger aria-label={tBoard("close")} />
          <Drawer.Header>
            <Drawer.Heading className="wg-display text-lg font-bold">
              {t("pullLabel", { vehicle: label })}
            </Drawer.Heading>
          </Drawer.Header>
          <Drawer.Body className="flex flex-col gap-3 pb-4">
            <p className="text-sm text-muted">{t("pullHint")}</p>
            <Button variant="primary" onPress={() => onPick(null)}>
              {t("nextFree")}
            </Button>
            <div className="grid gap-2 sm:grid-cols-2">
              {suitable.map(({ bay, fits, says }) => (
                <Button
                  key={bay.id}
                  fullWidth
                  variant="secondary"
                  className="h-auto min-h-12 flex-col items-start gap-0 py-2"
                  isDisabled={!fits}
                  onPress={() => onPick(bay.id)}
                >
                  <span className="font-semibold">
                    {tBoard("bayName", { code: bay.code, type: tBoard(`bayType.${bay.type}`) })}
                  </span>{" "}
                  <span className="text-xs font-normal">{says}</span>
                </Button>
              ))}
            </div>
            {unsuitable.length > 0 && (
              <p className="text-sm text-muted">
                {t("unsuitable", { bays: unsuitable.map((b) => b.code).join(", ") })}
              </p>
            )}
          </Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}
