"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button, CloseButton } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { Plate } from "@/components/plate";
import { formatPrice } from "@/lib/format";

// a tile picked, with the catalogue names of the Services it stands for
export type EstimateLine = { key: string; name: string; services: string; priceSen: number };

// what's ticked so far; the total is a display sum and WG Club prices it again
export function EstimateTray({
  size,
  lines,
  totalSen,
  onRemove,
  onBook,
}: {
  size: ShownSize;
  lines: EstimateLine[];
  totalSen: number;
  onRemove: (key: string) => void;
  onBook: () => void;
}) {
  const t = useTranslations("public.tray");
  const locale = useLocale();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const tray = ref.current;
    const root = document.documentElement;
    if (!tray) return;
    const fit = () => root.style.setProperty("--wg-tray", `${tray.offsetHeight}px`);
    fit();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    watch?.observe(tray);
    return () => {
      watch?.disconnect();
      root.style.removeProperty("--wg-tray");
    };
  }, []);

  return (
    <section
      ref={ref}
      aria-label={t("label")}
      className="wg-bottom-bar wg-estimate-tray fixed inset-x-0 z-20 border-t border-border bg-surface/95 backdrop-blur"
    >
      <div className="mx-auto max-w-6xl px-4 pt-3 md:px-6">
        {open && (
          <ul id={listId} className="mb-3 flex flex-col gap-2 border-b border-border pb-3 text-sm">
            {lines.map((line) => (
              <li key={line.key} className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p>{line.name}</p>
                  <p className="text-xs text-muted">{line.services}</p>
                </div>
                <span className="text-muted tabular-nums">{formatPrice(line.priceSen, locale)}</span>
                <CloseButton aria-label={t("remove", { name: line.name })} onPress={() => onRemove(line.key)} />
              </li>
            ))}
          </ul>
        )}
        <SizeLine size={size} />
        <div className="flex items-center gap-3 sm:gap-4">
          <div className="min-w-0 flex-1" aria-live="polite">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              onClick={() => setOpen((o) => !o)}
              className="-my-2 flex h-11 items-center gap-1 text-sm text-muted hover:text-foreground"
            >
              {t("count", { count: lines.length })}
              <Chevron open={open} />
            </button>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <p className="wg-display text-xl font-semibold tabular-nums">{formatPrice(totalSen, locale)}</p>
              <p className="text-xs text-muted">{t("confirmed")}</p>
            </div>
          </div>
          <Button variant="primary" onPress={onBook} className="max-md:h-11">
            {t("book")}
          </Button>
        </div>
      </div>
    </section>
  );
}

// the size the prices are for, and whether the visitor picked it; the tray and the hand-off both show it
export type ShownSize = { name: string; picked: boolean };

export function SizeLine({
  size,
  href = "#size",
  onChange,
}: {
  size: ShownSize;
  href?: string;
  onChange?: () => void;
}) {
  const t = useTranslations("public.tray");
  return (
    <p className="text-xs text-muted">
      <span>
        {size.picked
          ? t.rich("size", { size: size.name, plate: (chunks) => <Plate>{chunks}</Plate> })
          : t("sizeNotPicked", { size: size.name })}
      </span>
      {" · "}
      <a
        href={href}
        aria-label={t("changeSize")}
        onClick={onChange}
        className="-m-3 inline-block p-3 underline underline-offset-4 hover:text-foreground"
      >
        {t("change")}
      </a>
    </p>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
      className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
    >
      <path d="m6 15 6-6 6 6" />
    </svg>
  );
}
