"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import { localName } from "@/lib/club";
import type { Loaded, PublicBranches } from "@/lib/public-site";

const linkQuiet = "text-sm text-muted underline underline-offset-4 transition-colors hover:text-foreground";

// the foot of the page; the credit line and the Company names follow in the site footer
export function Contact({ branches }: { branches: Loaded<PublicBranches> }) {
  const t = useTranslations("public");
  const locale = useLocale();
  const id = useId();
  return (
    <section aria-labelledby={id} className="mx-auto w-full max-w-6xl px-4 py-12 md:px-6">
      <h2 id={id} className="sr-only">
        {t("footer.contact")}
      </h2>
      {branches.data && branches.data.branches.length > 0 && (
        <div className="grid gap-6 border-b border-separator pb-8 sm:grid-cols-3">
          {branches.data.branches.map((b) => (
            <div key={b.id} className="text-sm">
              <p className="font-medium">{localName(b.name, locale)}</p>
              <p className="mt-1 text-pretty text-muted">{localName(b.address, locale)}</p>
              <div className="mt-2 flex gap-4">
                <a
                  href={`https://wa.me/${b.phone.replace(/\D/g, "")}`}
                  target="_blank"
                  rel="noreferrer"
                  className={linkQuiet}
                >
                  {t("branches.whatsapp")}
                </a>
                {b.mapUrl && (
                  <a href={b.mapUrl} target="_blank" rel="noreferrer" className={linkQuiet}>
                    {t("branches.map")}
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="mt-6 flex flex-col gap-2 text-xs text-muted">
        <p>{t("footer.photos")}</p>
        <p className="flex flex-wrap gap-4">
          <a href="/booking-terms" className={linkQuiet}>
            {t("footer.bookingTerms")}
          </a>
          <a href="/credits" className={linkQuiet}>
            {t("footer.credits")}
          </a>
        </p>
      </div>
    </section>
  );
}
