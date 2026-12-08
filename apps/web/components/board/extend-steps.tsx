"use client";

import { Button } from "@heroui/react";
import { useTranslations } from "next-intl";
import { STEP_MIN } from "@/lib/jobs";
import { useDuration } from "@/lib/labels";

export function ExtendSteps({ steps, onChange }: { steps: number; onChange: (steps: number) => void }) {
  const t = useTranslations("board.actions");
  const duration = useDuration();
  return (
    <div className="flex items-center gap-2">
      <Button
        isIconOnly
        size="sm"
        variant="secondary"
        aria-label={t("lessTime")}
        isDisabled={steps <= 1}
        onPress={() => onChange(steps - 1)}
      >
        −
      </Button>
      <output aria-live="polite" className="wg-display min-w-20 text-center font-semibold tabular-nums">
        +{duration(steps * STEP_MIN)}
      </output>
      <Button isIconOnly size="sm" variant="secondary" aria-label={t("moreTime")} onPress={() => onChange(steps + 1)}>
        +
      </Button>
    </div>
  );
}
