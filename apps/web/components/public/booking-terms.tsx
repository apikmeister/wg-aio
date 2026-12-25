"use client";

import type { ReactNode } from "react";
import { Button } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DepositRules } from "@/components/deposit-rules";
import { ProblemState } from "@/components/problem-state";
import { useOpenHandoff } from "@/components/public/pages-shell";
import { EmptyState } from "@/components/states";
import { problemInfo } from "@/lib/api/problem";
import { mytDay } from "@/lib/board";
import { localName } from "@/lib/club";
import { formatDate } from "@/lib/format";
import type { Loaded, PublicBookingTerms } from "@/lib/public-site";

export function BookingTerms({ terms }: { terms: Loaded<PublicBookingTerms> }) {
  const t = useTranslations("public.terms");
  const locale = useLocale();
  const router = useRouter();
  const openHandoff = useOpenHandoff();

  let body: ReactNode;
  if (terms.data) {
    const text = localName(terms.data.body, locale);
    body = (
      <>
        <p className="text-sm text-muted">
          {t("version", { version: terms.data.version, date: formatDate(mytDay(terms.data.publishedAt), locale) })}
        </p>
        <DepositRules terms={terms.data} />
        <section className="flex max-w-prose flex-col gap-4 border-t border-separator pt-6 text-base/7 text-pretty">
          <h2 className="font-semibold">{t("inFull")}</h2>
          {text.split(/\n{2,}/).map((para, i) => (
            <p key={i} className="whitespace-pre-line text-muted">
              {para}
            </p>
          ))}
        </section>
      </>
    );
  } else if (problemInfo(terms.problem).slug === "not-found") {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = <ProblemState error={terms.problem} onRetry={() => router.refresh()} />;
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="wg-display text-3xl font-semibold text-balance">{t("title")}</h1>
      {body}
      <div className="flex flex-wrap gap-3 border-t border-separator pt-6">
        <Link href="/#prices" className={`${buttonVariants({ variant: "secondary" })} min-h-11`}>
          {t("seePrices")}
        </Link>
        <Button className="min-h-11" onPress={openHandoff}>
          {t("book")}
        </Button>
      </div>
    </div>
  );
}
