"use client";

import { Chip } from "@heroui/react";
import { useTranslations } from "next-intl";
import { DETAILER_STAGES } from "@wg/contract/client";
import { vehicleName } from "@/lib/club";
import type { DetailerJob, DetailerStage } from "@/lib/jobs";

// the dots, in order; a cancelled Job is on none of them
const DOTS: readonly DetailerStage[] = DETAILER_STAGES.filter((s) => s !== "cancelled");

export const vehicleLine = (vehicle: DetailerJob["vehicle"]) =>
  [vehicleName(vehicle), vehicle.colour].filter(Boolean).join(" · ");

export function StageChip({ stage }: { stage: DetailerStage }) {
  const t = useTranslations("myJobs.step");
  return (
    <Chip size="sm" color={stage === "in_progress" ? "accent" : "default"} variant="soft">
      {t(stage)}
    </Chip>
  );
}

// the current dot in yellow; the names are there for screen readers
export function StepDots({ stage }: { stage: DetailerStage }) {
  const t = useTranslations("myJobs");
  const current = DOTS.indexOf(stage);
  return (
    <div className="flex flex-col gap-2">
      <ol aria-label={t("steps")} className="flex items-center px-1">
        {DOTS.map((s, i) => (
          <li
            key={s}
            aria-current={i === current ? "step" : undefined}
            className="flex flex-1 items-center last:flex-none"
          >
            <span
              aria-hidden
              className={`size-3.5 shrink-0 rounded-full ${i === current ? "bg-accent ring-4 ring-accent/30" : i < current ? "bg-foreground/70" : "border-2 border-border bg-surface"}`}
            />
            {i < DOTS.length - 1 && (
              <span aria-hidden className={`h-0.5 flex-1 ${i < current ? "bg-foreground/70" : "bg-border"}`} />
            )}
            <span className="sr-only">{t(`step.${s}`)}</span>
          </li>
        ))}
      </ol>
      {current >= 0 && <p className="text-sm text-muted">{t("stepOf", { n: current + 1, total: DOTS.length })}</p>}
    </div>
  );
}
