"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";

// the foot of the page; the Branches' own buttons sit on their cards above
export function Contact() {
  const t = useTranslations("public");
  const id = useId();
  return (
    <section aria-labelledby={id} className="mx-auto w-full max-w-6xl px-4 py-12 md:px-6">
      <h2 id={id} className="sr-only">
        {t("footer.contact")}
      </h2>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <Link href="/booking-terms" className="underline-offset-4 hover:underline">
          {t("footer.terms")}
        </Link>
        <Link href="/credits" className="underline-offset-4 hover:underline">
          {t("footer.credits")}
        </Link>
      </div>
      <p className="mt-3 text-xs text-muted">{t("footer.photos")}</p>
    </section>
  );
}
