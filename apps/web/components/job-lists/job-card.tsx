import type { ReactNode } from "react";
import Link from "next/link";
import { Chip } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUpRight } from "@/components/arrow-up-right";
import { ProblemTag } from "@/components/jobs/problem-tag";
import { StepChip } from "@/components/jobs/step-chip";
import { Plate } from "@/components/plate";
import { mytDay } from "@/lib/board";
import { formatMyt, formatMytRange } from "@/lib/demo-time";
import { formatDay } from "@/lib/format";
import { useVehicleLabel } from "@/lib/labels";
import type { JobListItem } from "./parts";

// "10:00–13:30", or "Fri 11 Dec 10:00 – 18:00" when the Job began or ends on another day
function bayTime({ start, end }: JobListItem, today: string, locale: string) {
  if (mytDay(start) === today && mytDay(end) === today) return formatMytRange(start, end, locale);
  const dated = (iso: string) => {
    const day = mytDay(iso);
    const time = formatMyt(iso, locale, "time");
    return day === today ? time : `${formatDay(day, locale)} ${time}`;
  };
  return `${dated(start)} – ${dated(end)}`;
}

// a car already handed back fades, its chips along with the text
const QUIET = "text-muted [--default-soft-foreground:var(--muted)]";

// one of today's Jobs, read the way the desk spots the car: plate, step, car, people, Bay and time
export function JobCard({ job, today, href }: { job: JobListItem; today: string; href: string }) {
  const t = useTranslations("jobLists");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  const vehicleLabel = useVehicleLabel();
  const { plate } = job.vehicle;
  const collected = job.step === "collected";
  return (
    <li
      data-ready={job.step === "ready" || undefined}
      className={`group relative flex flex-col gap-1 rounded-[var(--radius)] border border-border px-3 py-2.5 outline-offset-2 outline-focus hover:border-accent has-[a:focus-visible]:outline-2 data-ready:border-accent data-ready:ring-1 data-ready:ring-accent data-ready:ring-inset ${
        collected ? QUIET : "bg-surface"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        {plate ? (
          <Plate size="full" quiet={collected}>
            {plate}
          </Plate>
        ) : (
          <DashedTag>{t("noPlate")}</DashedTag>
        )}
        <span className="flex flex-wrap justify-end gap-1">
          {job.openProblem && <ProblemTag />}
          <StepChip step={job.step} label={tStep(job.step)} />
        </span>
      </div>
      <div className="flex flex-col">
        <span className="font-semibold break-words">{vehicleLabel({ ...job.vehicle, plate: null })}</span>
        <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
          <span className="min-w-0 break-words">{job.customer.name ?? job.customer.firstName}</span>
          {job.detailer ? (
            <span className="min-w-0 break-words text-muted">{t("withDetailer", { name: job.detailer.name })}</span>
          ) : (
            <DashedTag>
              {!collected && <span aria-hidden className="size-1.5 rounded-full bg-accent ring-1 ring-foreground/40" />}
              {t("noDetailer")}
            </DashedTag>
          )}
        </span>
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-separator pt-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <Chip size="sm" variant="soft">
            {t("bay", { code: job.bay.code })}
          </Chip>
          <span className="text-sm font-semibold tabular-nums">{bayTime(job, today, locale)}</span>
          <span className="font-mono text-xs text-muted">{job.code}</span>
        </span>
        <Link
          href={href}
          aria-label={vehicleLabel(job.vehicle)}
          className="grid size-7 shrink-0 place-items-center rounded-full border border-field-border outline-none group-hover:border-accent group-hover:bg-accent group-hover:text-accent-foreground after:absolute after:inset-0"
        >
          <ArrowUpRight />
        </Link>
      </div>
    </li>
  );
}

function DashedTag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-field-border px-2 text-xs leading-5 font-semibold">
      {children}
    </span>
  );
}
