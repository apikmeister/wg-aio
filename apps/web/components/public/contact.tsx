"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { homeColumn } from "@/components/public/home-section";

// the foot of the page; the Branches' own buttons sit on their card above
export function Contact() {
  const t = useTranslations("public.footer");
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${homeColumn} pt-24 pb-10 md:pt-36`}>
      <h2 id={id} className="sr-only">
        {t("contact")}
      </h2>
      <WideWordmark />
      <div className="mt-8 flex flex-col gap-3 border-t border-white/10 pt-6 text-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-x-6">
          <Link href="/booking-terms" className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">
            {t("terms")}
          </Link>
          <Link href="/credits" className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">
            {t("credits")}
          </Link>
        </div>
        <p className="text-xs text-pretty text-muted">{t("photos")}</p>
      </div>
    </section>
  );
}

// the name stretched across the column at any width
function WideWordmark() {
  const name = useTranslations("app")("root");
  return (
    <svg viewBox="0 0 1000 118" aria-hidden className="block w-full">
      <text
        x="0"
        y="112"
        textLength="1000"
        lengthAdjust="spacingAndGlyphs"
        className="wg-display fill-white text-[150px] font-black uppercase"
      >
        {name}
      </text>
    </svg>
  );
}
