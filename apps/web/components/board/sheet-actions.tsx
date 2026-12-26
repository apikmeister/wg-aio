"use client";

import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Link from "next/link";
import { Button, Description, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { useBoardActions } from "@/components/board/actions";
import { BayRadios } from "@/components/board/bay-radios";
import { ExtendSteps } from "@/components/board/extend-steps";
import { checkInPath, moveProblem, openStarts, suits } from "@/lib/board";
import type { Board, BoardBay, BoardItem } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { STEP_MIN } from "@/lib/jobs";
import { useDuration, useVehicleLabel } from "@/lib/labels";

type SectionProps = { label: string; children: ReactNode; onSubmit: () => void; id?: string };

function Section({ label, children, onSubmit, id }: SectionProps) {
  return (
    <form
      id={id}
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

// which Branch the board is for, and who is looking at it
export const SheetContext = createContext<{ branchId: string; viewer: string | null }>({
  branchId: "",
  viewer: null,
});

export function SheetActions(props: Props) {
  const actions = useBoardActions();
  const { item } = props;
  if (!actions) return null;
  return (
    <>
      {item.kind === "booking" ? (
        item.status === "no_show" ? (
          <UndoNoShow {...props} />
        ) : (
          <>
            {item.clash && item.suggestedMove && <SuggestedMove {...props} />}
            <MoveToggle {...props} />
          </>
        )
      ) : (
        item.status === "in_progress" && <ExtendForm {...props} />
      )}
    </>
  );
}

type Step = {
  label: "open" | "openBooking" | "openJob" | "checkIn" | "finishCheckIn" | "checkout";
  href: string;
  // a full page load, so Check-in and a Detailer's Job get the camera
  page?: true;
  quiet?: true;
};

// the first is what the item needs next; reschedule, cancel and the payments live on its own page
export function NextSteps({ item }: { item: BoardItem }) {
  const { branchId, viewer } = useContext(SheetContext);
  const actions = useBoardActions();
  if (!actions) {
    // a Detailer can only open the Jobs given to them
    if (item.kind !== "job" || !viewer || item.detailer?.id !== viewer) return null;
    return <Steps steps={[{ label: "open", href: `/my-jobs/${item.id}`, page: true, quiet: true }]} />;
  }
  const steps: Step[] = [];
  if (item.kind === "booking") {
    if (item.canCheckIn) {
      // the board's phones are masked, so a car with no plate is found from Check-in's own list
      steps.push({ label: "checkIn", href: checkInPath({ branchId, plate: item.vehicle.plate }), page: true });
    }
    steps.push({ label: "openBooking", href: `/bookings/${item.id}` });
  } else {
    if (item.status === "checked_in")
      steps.push({ label: "finishCheckIn", href: checkInPath({ job: item.id }), page: true });
    if (item.status === "ready") steps.push({ label: "checkout", href: `/jobs/${item.id}/checkout` });
    steps.push({ label: "openJob", href: `/jobs/${item.id}` });
  }
  return <Steps steps={steps} />;
}

function Steps({ steps }: { steps: Step[] }) {
  const t = useTranslations("board.actions");
  return (
    <div className="flex flex-wrap gap-2">
      {steps.map((s, i) => {
        const className = buttonVariants({ variant: i === 0 && !s.quiet ? "primary" : "secondary", size: "sm" });
        return s.page ? (
          <a key={s.label} href={s.href} className={className}>
            {t(s.label)}
          </a>
        ) : (
          <Link key={s.label} href={s.href} className={className}>
            {t(s.label)}
          </Link>
        );
      })}
    </div>
  );
}

function SuggestedMove({ board, item, onDone }: Props) {
  const t = useTranslations("board.actions");
  const locale = useLocale();
  const actions = useBoardActions()!;
  const label = useVehicleLabel();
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
          actions.move({ bookingId: item.id, label: label(item.vehicle), bayId, start });
          onDone();
        }}
      >
        {t("moveTo", { bay: code, time: formatMyt(start, locale, "time") })}
      </Button>
    </div>
  );
}

function MoveToggle(props: Props) {
  const t = useTranslations("board.actions");
  const [open, setOpen] = useState(false);
  const formId = useId();
  if (openStarts(props.board).length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <Button
        size="sm"
        variant="secondary"
        className="self-start"
        aria-expanded={open}
        {...(open ? { "aria-controls": formId } : {})}
        onPress={() => setOpen(!open)}
      >
        {t("moveToggle")}
      </Button>
      {open && <MoveForm {...props} id={formId} />}
    </div>
  );
}

function MoveForm({ board, bay, item, onDone, id }: Props & { id: string }) {
  const t = useTranslations("board.actions");
  const locale = useLocale();
  const actions = useBoardActions()!;
  const label = useVehicleLabel();
  const [bayId, setBayId] = useState(bay.id);
  const starts = openStarts(board);
  const [picked, setPicked] = useState(item.start);
  const target = board.bays.find((b) => b.id === bayId) ?? bay;
  const problemAt = (s: string) => moveProblem(board, target, item, s);
  const start = starts.includes(picked) && !problemAt(picked) ? picked : null;

  // it opens under the details, often below the screen
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "start" });
    box.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div ref={box} tabIndex={-1} className="scroll-mt-4 outline-none">
      <Section
        id={id}
        label={t("move")}
        onSubmit={() => {
          if (!start) return;
          actions.move({ bookingId: item.id, label: label(item.vehicle), bayId, start }, { undoable: true });
          onDone();
        }}
      >
        <BayRadios
          bays={board.bays}
          label={t("bay")}
          value={bayId}
          onChange={setBayId}
          refuse={(b) => (item.kind === "booking" && !suits(b.type, item.bayType) ? t("problem.unsuitable") : null)}
        />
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
              const [key] = keys;
              if (typeof key === "string") setPicked(key);
            }}
          >
            {starts.map((s) => (
              <ToggleButton
                key={s}
                id={s}
                size="sm"
                isDisabled={problemAt(s) !== null}
                className="min-w-0 tabular-nums"
              >
                {formatMyt(s, locale, "time")}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Description>
            {starts.some((s) => !problemAt(s)) ? t("moveHint") : t("noStart", { bay: target.code })}
          </Description>
        </div>
        <Button type="submit" variant="primary" size="sm" className="self-start" isDisabled={!start || actions.busy}>
          {t("move")}
        </Button>
      </Section>
    </div>
  );
}

function ExtendForm({ item, onDone }: Props) {
  const t = useTranslations("board.actions");
  const actions = useBoardActions()!;
  const duration = useDuration();
  const label = useVehicleLabel();
  const [steps, setSteps] = useState(1);
  const by = duration(steps * STEP_MIN);
  return (
    <Section
      label={t("extend")}
      onSubmit={() => {
        actions.extend({ jobId: item.id, label: label(item.vehicle), steps });
        onDone();
      }}
    >
      <p className="text-sm text-muted">{t("extendHint")}</p>
      <ExtendSteps steps={steps} onChange={setSteps} />
      <Button type="submit" variant="secondary" size="sm" className="self-start" isDisabled={actions.busy}>
        {t("extendBy", { duration: by })}
      </Button>
    </Section>
  );
}

function UndoNoShow({ item, onDone }: Props) {
  const t = useTranslations("board.actions");
  const actions = useBoardActions()!;
  const label = useVehicleLabel();
  return (
    <div className="flex flex-col items-start gap-2 border-t border-separator pt-3">
      <p className="text-sm text-muted">{t("undoHint")}</p>
      <Button
        size="sm"
        variant="secondary"
        isDisabled={actions.busy}
        onPress={() => {
          actions.undo({ bookingId: item.id, label: label(item.vehicle) });
          onDone();
        }}
      >
        {t("undo")}
      </Button>
    </div>
  );
}
