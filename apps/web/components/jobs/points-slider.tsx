"use client";

import { Label, Slider } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { formatCount } from "@/lib/format";
import type { JobBill } from "@/lib/jobs";

// a Job's bill or a car sale's preview: the server's Points rule and what the Customer has
export type PointsBalance = Pick<JobBill, "pointsRule" | "pointsDebt" | "spendablePoints">;

export function usePointsRule(balance: Pick<PointsBalance, "pointsRule">): string;
export function usePointsRule(balance: Pick<PointsBalance, "pointsRule"> | undefined): string | undefined;
export function usePointsRule(balance: Pick<PointsBalance, "pointsRule"> | undefined) {
  const t = useTranslations("bill");
  const locale = useLocale();
  if (!balance) return undefined;
  return t("pointsRule", {
    step: formatCount(balance.pointsRule.step, locale),
    min: formatCount(balance.pointsRule.min, locale),
  });
}

export function PointsSlider({
  balance,
  most,
  points,
  onChange,
  messages,
  name = "",
  label,
  hint,
}: {
  balance: PointsBalance;
  most: number;
  points: number;
  onChange: (points: number) => void;
  messages: string;
  name?: string;
  label?: string;
  hint?: string;
}) {
  const t = useTranslations(messages);
  const tBill = useTranslations("bill");
  const locale = useLocale();
  const rule = usePointsRule(balance);
  const { step, min } = balance.pointsRule;

  if (balance.pointsDebt) return <p className="text-sm font-medium">{t("pointsDebt", { name })}</p>;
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
        <Label>{label ?? tBill("pointsLabel")}</Label>
        <Slider.Output className="wg-display font-semibold tabular-nums">{formatCount(points, locale)}</Slider.Output>
      </div>
      <Slider.Track>
        <Slider.Fill />
        <Slider.Thumb />
      </Slider.Track>
      <p className="text-xs text-muted">
        {hint ?? tBill("spendable", { spendable: formatCount(balance.spendablePoints, locale) })} {rule}
      </p>
    </Slider>
  );
}
