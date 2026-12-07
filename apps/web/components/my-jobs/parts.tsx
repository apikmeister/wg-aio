"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import { Chip } from "@heroui/react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/problem-state";
import { problemInfo } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { DETAILER_STEPS, detailerStep } from "@/lib/jobs";
import type { DetailerJob, DetailerStep } from "@/lib/jobs";

export const vehicleLine = ({ make, model, colour, plate }: DetailerJob["vehicle"]) =>
  [[make, model].filter(Boolean).join(" ") || plate, colour].filter(Boolean).join(" · ");

export const bayTime = (job: Pick<DetailerJob, "start" | "end">, locale: string) =>
  `${formatMyt(job.start, locale, "time")}–${formatMyt(job.end, locale, "time")}`;

export function StepChip({ job }: { job: Pick<DetailerJob, "step" | "agreedWork"> }) {
  const t = useTranslations("myJobs.step");
  const step = detailerStep(job);
  return (
    <Chip size="sm" color={step === "in_progress" ? "accent" : "default"} variant="soft">
      {t(step)}
    </Chip>
  );
}

// six dots, the current one in yellow; the names are there for screen readers
export function StepDots({ step }: { step: DetailerStep }) {
  const t = useTranslations("myJobs");
  const current = DETAILER_STEPS.indexOf(step as (typeof DETAILER_STEPS)[number]);
  return (
    <div className="flex flex-col gap-2">
      <ol aria-label={t("steps")} className="flex items-center px-1">
        {DETAILER_STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={i === current ? "step" : undefined}
            className="flex flex-1 items-center last:flex-none"
          >
            <span
              aria-hidden
              className={`size-3.5 shrink-0 rounded-full ${i === current ? "bg-accent ring-4 ring-accent/30" : i < current ? "bg-foreground/70" : "border-2 border-border bg-surface"}`}
            />
            {i < DETAILER_STEPS.length - 1 && (
              <span aria-hidden className={`h-0.5 flex-1 ${i < current ? "bg-foreground/70" : "bg-border"}`} />
            )}
            <span className="sr-only">{t(`step.${s}`)}</span>
          </li>
        ))}
      </ol>
      {current >= 0 && (
        <p className="text-sm text-muted">{t("stepOf", { n: current + 1, total: DETAILER_STEPS.length })}</p>
      )}
    </div>
  );
}

export function Card({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4"
    >
      <h2 id={id} className="wg-display text-base font-bold">
        {label}
      </h2>
      {children}
    </section>
  );
}

// the server's problem in this screen's words where it has some
export function MyJobsProblem({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useTranslations("myJobs");
  if (!error) return null;
  const problem = problemInfo(error);
  const key = `problems.${problem.slug}`;
  return (
    <ProblemAlert problem={problem} text={t.has(key) ? t(key as "problems.job-closed") : undefined} onRetry={onRetry} />
  );
}
