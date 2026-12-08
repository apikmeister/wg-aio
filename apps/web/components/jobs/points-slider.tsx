"use client";

import { Label, Slider } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { formatCount } from "@/lib/format";
import type { JobBill } from "@/lib/jobs";

// Points in the server's steps, up to the most it allows; `messages` holds the screen's own words
export function PointsSlider({
  bill,
  most,
  points,
  onChange,
  messages,
  name = "",
}: {
  bill: JobBill;
  most: number;
  points: number;
  onChange: (points: number) => void;
  messages: string;
  name?: string;
}) {
  const t = useTranslations(messages);
  const locale = useLocale();
  const { step, min } = bill.pointsRule;

  if (bill.pointsDebt) return <p className="text-sm font-medium">{t("pointsDebt", { name })}</p>;
  if (most === 0) {
    return <p className="text-sm text-muted">{t("tooFewPoints", { min: formatCount(min, locale), name })}</p>;
  }

  // 0, or at least the minimum: a pull below it lands on whichever end it's nearer
  const snap = (value: number) => (value > 0 && value < min ? (value < points ? 0 : min) : value);
  return (
    <Slider
      minValue={0}
      maxValue={most}
      step={step}
      value={points}
      onChange={(v) => onChange(snap(Array.isArray(v) ? (v[0] ?? 0) : v))}
      className="flex w-full flex-col gap-2"
    >
      <div className="flex items-baseline justify-between gap-3">
        <Label>{t("pointsLabel")}</Label>
        <Slider.Output className="wg-display font-semibold tabular-nums">{formatCount(points, locale)}</Slider.Output>
      </div>
      <Slider.Track>
        <Slider.Fill />
        <Slider.Thumb />
      </Slider.Track>
      <p className="text-xs text-muted">
        {t("pointsHint", {
          spendable: formatCount(bill.spendablePoints, locale),
          step: formatCount(step, locale),
          min: formatCount(min, locale),
        })}
      </p>
    </Slider>
  );
}
