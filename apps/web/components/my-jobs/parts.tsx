"use client";

import { useTranslations } from "next-intl";
import { DETAILER_STAGES } from "@wg/contract/client";
import { Stepper } from "@/components/jobs/stepper";
import { vehicleName } from "@/lib/club";
import type { DetailerJob, DetailerStage } from "@/lib/jobs";

// the dots, in order; a cancelled Job is on none of them
const DOTS: readonly DetailerStage[] = DETAILER_STAGES.filter((s) => s !== "cancelled");

export const vehicleLine = (vehicle: DetailerJob["vehicle"]) =>
  [vehicleName(vehicle), vehicle.colour].filter(Boolean).join(" · ");

export function StepDots({ stage }: { stage: DetailerStage }) {
  const t = useTranslations("myJobs");
  const current = DOTS.indexOf(stage);
  return (
    <Stepper
      label={t("steps")}
      steps={DOTS.map((s) => t(`step.${s}`))}
      current={current}
      stepOf={current >= 0 ? t("stepOf", { n: current + 1, total: DOTS.length }) : null}
    />
  );
}
