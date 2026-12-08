"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { Plate } from "@/components/public/plate";
import { formatPrice } from "@/lib/format";
import type { SizeClass } from "@/lib/public-site";

export type EstimateLine = { code: string; name: string; priceSen: number };

// what's ticked so far; the total is a display sum and WG Club prices it again
export function EstimateTray({
  size,
  lines,
  totalSen,
  onClear,
  onBook,
}: {
  size: SizeClass;
  lines: EstimateLine[];
  totalSen: number;
  onClear: () => void;
  onBook: () => void;
}) {
  const t = useTranslations("public.tray");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-label={t("label")}
      className="wg-bottom-bar fixed inset-x-0 z-20 border-t border-border bg-surface/95 backdrop-blur"
    >
      <div className="mx-auto max-w-6xl px-4 pt-3 md:px-6">
        {open && (
          <ul className="mb-3 flex flex-col gap-1 border-b border-border pb-3 text-sm">
            {lines.map((line) => (
              <li key={line.code} className="flex justify-between gap-3">
                <span className="min-w-0">{line.name}</span>
                <span className="text-muted tabular-nums">{formatPrice(line.priceSen, locale)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-3 sm:gap-4">
          <Plate>{size}</Plate>
          <div className="min-w-0 flex-1" aria-live="polite">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
              className="text-xs text-muted underline-offset-4 hover:underline"
            >
              {t("count", { count: lines.length })}
            </button>
            <p className="wg-display text-xl font-semibold tabular-nums">{formatPrice(totalSen, locale)}</p>
            <p className="text-xs text-muted">{t("confirmed")}</p>
          </div>
          <Button variant="ghost" size="sm" onPress={onClear}>
            {t("clear")}
          </Button>
          <Button variant="primary" onPress={onBook}>
            {t("book")}
          </Button>
        </div>
      </div>
    </section>
  );
}
