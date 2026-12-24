"use client";

import { useId } from "react";
import { ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/states";
import type { Json } from "@/lib/club";
import { mytDay } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { formatCount } from "@/lib/format";
import { STEPS } from "@/lib/jobs";
import { JobCard } from "./job-card";
import { jobHref } from "./parts";
import type { JobListItem } from "./parts";

export type Today = Json<"/api/admin/today", "get">;
export type TodayStep = (typeof STEPS)[number];
export type StepChoice = TodayStep | "all";

// what the desk has to act on first
const DESK_ORDER: JobListItem["step"][] = ["ready", "qc", "in_progress", "checked_in", "collected"];

const byStart = (a: JobListItem, b: JobListItem) => Date.parse(a.start) - Date.parse(b.start);
const byDeskOrder = (a: JobListItem, b: JobListItem) =>
  DESK_ORDER.indexOf(a.step) - DESK_ORDER.indexOf(b.step) || byStart(a, b);

export const countOf = (counts: Today["counts"], steps: readonly TodayStep[]) =>
  steps.reduce((sum, s) => sum + (counts[s] ?? 0), 0);

export function TodayJobs({
  today,
  step,
  onStep,
  detailer,
}: {
  today: Today;
  step: StepChoice;
  onStep: (step: StepChoice) => void;
  detailer: boolean;
}) {
  const t = useTranslations("jobLists");
  const tStep = useTranslations("dashboard.steps");
  const id = useId();
  const shown = today.jobs.filter((j) => step === "all" || j.step === step).sort(byDeskOrder);
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between xl:gap-6">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 id={id} className="wg-display text-lg font-semibold">
            {t("jobsTitle")}
          </h2>
          <StartTimes jobs={today.jobs.filter((j) => mytDay(j.start) === today.date)} />
        </div>
        <StepFilter counts={today.counts} step={step} onStep={onStep} />
      </div>
      {today.jobs.length === 0 ? (
        <EmptyState title={t("noneToday")} body={t("noneTodayBody")} />
      ) : step !== "all" && shown.length === 0 ? (
        <EmptyState title={t("noneAtStep", { step: tStep(step) })} />
      ) : (
        <ul aria-labelledby={id} className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((job) => (
            <JobCard key={job.id} job={job} today={today.date} href={jobHref(job.id, detailer)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function StartTimes({ jobs }: { jobs: JobListItem[] }) {
  const t = useTranslations("jobLists");
  const locale = useLocale();
  if (jobs.length === 0) return null;
  const starts = new Map<string, number>();
  for (const job of [...jobs].sort(byStart)) {
    const time = formatMyt(job.start, locale, "time");
    starts.set(time, (starts.get(time) ?? 0) + 1);
  }
  const list = [...starts].map(([time, count]) => `${time} ×${formatCount(count, locale)}`).join(" · ");
  return <p className="text-sm text-muted tabular-nums">{t("starts", { list })}</p>;
}

function StepFilter({
  counts,
  step,
  onStep,
}: {
  counts: Today["counts"];
  step: StepChoice;
  onStep: (step: StepChoice) => void;
}) {
  const t = useTranslations("jobLists");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  const choices = [
    { id: "all", label: t("all"), count: countOf(counts, STEPS) },
    ...STEPS.map((s) => ({ id: s, label: tStep(s), count: countOf(counts, [s]) })),
  ] as const;
  return (
    // scrolls sideways on a phone, with room for the focus ring
    <div className="-mx-4 -my-1 overflow-x-auto px-4 py-1 xl:shrink-0">
      <ToggleButtonGroup
        aria-label={t("byStep")}
        selectionMode="single"
        disallowEmptySelection
        isDetached
        size="sm"
        selectedKeys={[step]}
        onSelectionChange={([picked]) => {
          const choice = choices.find((c) => c.id === picked);
          if (choice) onStep(choice.id);
        }}
      >
        {choices.map(({ id, label, count }) => (
          <ToggleButton
            key={id}
            id={id}
            className="shrink-0 [--toggle-button-bg-selected-hover:var(--accent)] [--toggle-button-bg-selected:var(--accent)] [--toggle-button-fg-selected:var(--accent-foreground)]"
          >
            <span>
              {label} <span className="ml-0.5 font-normal tabular-nums">{formatCount(count, locale)}</span>
            </span>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </div>
  );
}
