"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Button, Description, Label, Radio, RadioGroup, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { useBoardActions, vehicleText } from "@/components/board/actions";
import { openStarts, sameInstant } from "@/lib/board";
import type { Board, BoardBay, BoardItem } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";

const MAX_STEPS = 16;
const STEP_MIN = 30;

export function useDuration() {
  const t = useTranslations("board.actions");
  return (total: number) => {
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    if (!hours) return t("durationM", { minutes });
    return minutes ? t("durationHM", { hours, minutes }) : t("durationH", { hours });
  };
}

function Section({ label, children, onSubmit }: { label: string; children: ReactNode; onSubmit: () => void }) {
  return (
    <form
      aria-label={label}
      className="flex flex-col gap-3 border-t border-separator pt-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <h3 className="font-semibold">{label}</h3>
      {children}
    </form>
  );
}

type Props = { board: Board; bay: BoardBay; item: BoardItem; onDone: () => void };

// what staff can do to one card; nothing at all for a Detailer
export function SheetActions(props: Props) {
  const actions = useBoardActions();
  const { item } = props;
  if (!actions) return null;
  if (item.kind === "booking") {
    if (item.status === "no_show") return <UndoNoShow {...props} />;
    return (
      <>
        {item.clash && item.suggestedMove && <SuggestedMove {...props} />}
        <MoveForm {...props} />
      </>
    );
  }
  return item.status === "in_progress" ? <ExtendForm {...props} /> : null;
}

function useLabel() {
  const t = useTranslations("board");
  return (item: BoardItem) => vehicleText(item.vehicle, t("noVehicle"));
}

function SuggestedMove({ board, item, onDone }: Props) {
  const t = useTranslations("board.actions");
  const locale = useLocale();
  const actions = useBoardActions()!;
  const label = useLabel();
  if (item.kind !== "booking" || !item.suggestedMove) return null;
  const { bayId, start } = item.suggestedMove;
  const code = board.bays.find((b) => b.id === bayId)?.code ?? "";
  return (
    <div className="flex flex-col items-start gap-2 rounded-md border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-soft-foreground">
      <p>{t("clashHere")}</p>
      <Button
        size="sm"
        variant="danger"
        isDisabled={actions.busy}
        onPress={() => {
          actions.move({ bookingId: item.id, label: label(item), bayId, start });
          onDone();
        }}
      >
        {t("moveTo", { bay: code, time: formatMyt(start, locale, "time") })}
      </Button>
    </div>
  );
}

function MoveForm({ board, bay, item, onDone }: Props) {
  const t = useTranslations("board.actions");
  const tBoard = useTranslations("board");
  const locale = useLocale();
  const actions = useBoardActions()!;
  const label = useLabel();
  const [bayId, setBayId] = useState(bay.id);
  const starts = openStarts(board);
  const [start, setStart] = useState(starts.find((s) => sameInstant(s, item.start)) ?? starts[0] ?? null);
  if (starts.length === 0) return null;
  const bays = board.bays.filter((b) => b.active);

  return (
    <Section
      label={t("move")}
      onSubmit={() => {
        if (!start) return;
        actions.move({ bookingId: item.id, label: label(item), bayId, start });
        onDone();
      }}
    >
      <RadioGroup value={bayId} onChange={setBayId} className="flex flex-col gap-2">
        <Label>{t("bay")}</Label>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {bays.map((b) => (
            <Radio key={b.id} value={b.id}>
              <Radio.Content>
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>
                <Label>{tBoard("bayName", { code: b.code, type: tBoard(`bayType.${b.type}`) })}</Label>
              </Radio.Content>
            </Radio>
          ))}
        </div>
      </RadioGroup>
      <div className="flex flex-col gap-2">
        <p id={`start-${item.id}`} className="text-sm font-medium">
          {t("start")}
        </p>
        <ToggleButtonGroup
          aria-labelledby={`start-${item.id}`}
          selectionMode="single"
          disallowEmptySelection
          isDetached
          fullWidth
          className="grid grid-cols-4 gap-2 sm:grid-cols-6"
          selectedKeys={start ? [start] : []}
          onSelectionChange={(keys) => {
            const [picked] = keys;
            if (typeof picked === "string") setStart(picked);
          }}
        >
          {starts.map((s) => (
            <ToggleButton key={s} id={s} size="sm" className="min-w-0 tabular-nums">
              {formatMyt(s, locale, "time")}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Description>{t("moveHint")}</Description>
      </div>
      <Button type="submit" variant="primary" size="sm" className="self-start" isDisabled={!start || actions.busy}>
        {t("move")}
      </Button>
    </Section>
  );
}

function ExtendForm({ item, onDone }: Props) {
  const t = useTranslations("board.actions");
  const actions = useBoardActions()!;
  const duration = useDuration();
  const label = useLabel();
  const [steps, setSteps] = useState(1);
  const by = duration(steps * STEP_MIN);
  return (
    <Section
      label={t("extend")}
      onSubmit={() => {
        actions.extend({ jobId: item.id, label: label(item), steps });
        onDone();
      }}
    >
      <p className="text-sm text-muted">{t("extendHint")}</p>
      <div className="flex items-center gap-2">
        <Button
          isIconOnly
          size="sm"
          variant="secondary"
          aria-label={t("lessTime")}
          isDisabled={steps <= 1}
          onPress={() => setSteps(steps - 1)}
        >
          −
        </Button>
        <output aria-live="polite" className="wg-display min-w-20 text-center font-semibold tabular-nums">
          +{by}
        </output>
        <Button
          isIconOnly
          size="sm"
          variant="secondary"
          aria-label={t("moreTime")}
          isDisabled={steps >= MAX_STEPS}
          onPress={() => setSteps(steps + 1)}
        >
          +
        </Button>
      </div>
      <Button type="submit" variant="primary" size="sm" className="self-start" isDisabled={actions.busy}>
        {t("extendBy", { duration: by })}
      </Button>
    </Section>
  );
}

function UndoNoShow({ item, onDone }: Props) {
  const t = useTranslations("board.actions");
  const actions = useBoardActions()!;
  const label = useLabel();
  return (
    <div className="flex flex-col items-start gap-2 border-t border-separator pt-3">
      <p className="text-sm text-muted">{t("undoHint")}</p>
      <Button
        size="sm"
        variant="secondary"
        isDisabled={actions.busy}
        onPress={() => {
          actions.undo({ bookingId: item.id, label: label(item) });
          onDone();
        }}
      >
        {t("undo")}
      </Button>
    </div>
  );
}
