"use client";

import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { ProblemState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { problemInfo } from "@/lib/api/browser";
import { mytDay } from "@/lib/board";
import { localName } from "@/lib/club";
import { formatDate } from "@/lib/format";
import type { Loaded, PublicBookingTerms } from "@/lib/public-site";

export function BookingTerms({ terms }: { terms: Loaded<PublicBookingTerms> }) {
  const t = useTranslations("public.terms");
  const locale = useLocale();
  const router = useRouter();

  let body: ReactNode;
  if (terms.data) {
    const text = localName(terms.data.body, locale);
    body = (
      <>
        <p className="text-sm text-muted">
          {t("version", { version: terms.data.version, date: formatDate(mytDay(terms.data.publishedAt), locale) })}
        </p>
        <div className="flex max-w-prose flex-col gap-4 text-base/7 text-pretty">
          {text.split(/\n{2,}/).map((para, i) => (
            <p key={i} className="whitespace-pre-line">
              {para}
            </p>
          ))}
        </div>
      </>
    );
  } else if (problemInfo(terms.problem).slug === "not-found") {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = <ProblemState error={terms.problem} onRetry={() => router.refresh()} />;
  }

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-10 md:px-6">
      <h1 className="wg-display text-3xl font-semibold text-balance">{t("title")}</h1>
      {body}
    </main>
  );
}
