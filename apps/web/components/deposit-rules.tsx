"use client";

import { useState } from "react";
import { Button, Modal, Skeleton } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatPrice } from "@/lib/format";
import type { PublicBookingTerms } from "@/lib/public-site";

type Terms = Pick<PublicBookingTerms, "cutoffHours" | "depositRule" | "deposit" | "holdMinutes">;

// the same sentences wherever the Deposit comes up, built from the rules rather than the Owner's wording
export function useDepositWords() {
  const t = useTranslations("deposit");
  const locale = useLocale();
  return (terms: Terms) => {
    const { fixedSen, minBookingSen } = terms.deposit;
    const amount = formatPrice(fixedSen, locale);
    const rule = terms.depositRule;
    return {
      amount:
        fixedSen === 0
          ? t("none")
          : minBookingSen > 0
            ? t("amount", { amount, min: formatPrice(minBookingSen, locale) })
            : t("amountAll", { amount }),
      pay: t("pay", { minutes: terms.holdMinutes }),
      change: `${rule.refundBeforeCutoff ? t("refundBefore", { hours: terms.cutoffHours }) : t("noRefund")} ${
        rule.keepInsideCutoff ? t("keepInside") : t("refundInside")
      }`,
      noShow: rule.keepOnNoShow ? t("keepNoShow") : t("refundNoShow"),
    };
  };
}

// a few headed rules with the amounts in them, then the Owner's own wording
export function DepositRules({ terms }: { terms: Terms }) {
  const t = useTranslations("deposit");
  const words = useDepositWords()(terms);
  const rules = [
    ["amountTitle", words.amount],
    ...(terms.deposit.fixedSen > 0
      ? [
          ["payTitle", words.pay],
          ["changeTitle", words.change],
          ["noShowTitle", words.noShow],
        ]
      : []),
  ] as const;
  return (
    <dl className="flex max-w-prose flex-col gap-4">
      {rules.map(([title, text]) => (
        <div key={title} className="flex flex-col gap-1">
          <dt className="font-semibold">{t(title)}</dt>
          <dd className="text-pretty text-muted">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

export const useBookingTerms = (enabled = true) =>
  useQuery({
    queryKey: ["booking-terms"],
    enabled,
    queryFn: () => dataOrThrow(api.GET("/api/public/booking-terms")),
  });

// a link that opens the Booking Terms over the page, so nobody loses what they've picked
export function TermsLink() {
  const t = useTranslations("deposit");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const terms = useBookingTerms(open);
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="self-start px-0 underline underline-offset-4"
        onPress={() => setOpen(true)}
      >
        {t("read")}
      </Button>
      <Modal.Backdrop isOpen={open} onOpenChange={setOpen}>
        <Modal.Container placement="auto" size="md" scroll="inside">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Heading className="wg-display text-2xl font-semibold">{t("sheetTitle")}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-6">
              {terms.isError ? (
                <ProblemState error={terms.error} onRetry={() => void terms.refetch()} />
              ) : !terms.data ? (
                <Skeleton className="h-48 w-full rounded-[var(--radius)]" />
              ) : (
                <>
                  <DepositRules terms={terms.data} />
                  <section className="flex flex-col gap-2 border-t border-separator pt-4">
                    <h3 className="text-sm font-semibold">{t("inFull")}</h3>
                    <p className="text-sm whitespace-pre-line text-pretty text-muted">
                      {localName(terms.data.body, locale)}
                    </p>
                  </section>
                </>
              )}
            </Modal.Body>
            <Modal.Footer>
              <Button variant="secondary" onPress={() => setOpen(false)}>
                {t("close")}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
}
