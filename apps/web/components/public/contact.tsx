"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { BranchLinks } from "@/components/public/branches";
import { localName } from "@/lib/club";
import type { Loaded, PublicBranches } from "@/lib/public-site";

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
              <BranchLinks branch={b} className="mt-2" />
            </div>
          ))}
        </div>
      )}
      <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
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
