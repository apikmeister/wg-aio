"use client";

import { Label, Slider } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { formatCount } from "@/lib/format";
import type { JobBill } from "@/lib/jobs";

export function usePointsRule(bill: JobBill) {
  const t = useTranslations("bill");
  const locale = useLocale();
  return t("pointsRule", {
    step: formatCount(bill.pointsRule.step, locale),
    min: formatCount(bill.pointsRule.min, locale),
  });
}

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
  const tBill = useTranslations("bill");
  const locale = useLocale();
  const rule = usePointsRule(bill);
  const { step, min } = bill.pointsRule;

  if (bill.pointsDebt) return <p className="text-sm font-medium">{t("pointsDebt", { name })}</p>;
  if (most === 0) {
    return <p className="text-sm text-muted">{t("tooFewPoints", { min: formatCount(min, locale), name })}</p>;
  }

  // below the minimum, a pull lands on whichever end it's nearer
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
        <Label>{tBill("pointsLabel")}</Label>
        <Slider.Output className="wg-display font-semibold tabular-nums">{formatCount(points, locale)}</Slider.Output>
      </div>
      <Slider.Track>
        <Slider.Fill />
        <Slider.Thumb />
      </Slider.Track>
      <p className="text-xs text-muted">
        {tBill("spendable", { spendable: formatCount(bill.spendablePoints, locale) })} {rule}
      </p>
    </Slider>
  );
}
