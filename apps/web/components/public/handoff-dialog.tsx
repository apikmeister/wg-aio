"use client";

import { Button, Modal } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { useDepositWords } from "@/components/deposit-rules";
import { SizeLine } from "@/components/public/estimate-tray";
import type { EstimateLine, ShownSize } from "@/components/public/estimate-tray";
import { formatPrice } from "@/lib/format";
import { sectionHref } from "@/lib/public-site";
import type { PublicBookingTerms } from "@/lib/public-site";

export type CarriedOver =
  | { kind: "booking"; size: ShownSize; lines: EstimateLine[]; estimate: string }
  | { kind: "quotation"; service: string };

export function HandoffDialog({
  isOpen,
  onClose,
  href,
  carried,
  terms,
  page = "",
}: {
  isOpen: boolean;
  onClose: () => void;
  href: string;
  carried: CarriedOver | null;
  // the Deposit, said before WG Club asks for it
  terms?: PublicBookingTerms | null | undefined;
  // where the size picker is, when that's not the page this opened on
  page?: "/" | "";
}) {
  const t = useTranslations("public.handoff");
  const tTray = useTranslations("public.tray");
  const locale = useLocale();
  const words = useDepositWords();
  const deposit =
    terms && terms.deposit.fixedSen > 0
      ? `${t(terms.deposit.minBookingSen > 0 ? "deposit" : "depositAll", {
          amount: formatPrice(terms.deposit.fixedSen, locale),
          min: formatPrice(terms.deposit.minBookingSen, locale),
        })} ${words(terms).change}`
      : null;
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Modal.Container placement="auto" size="sm">
        <Modal.Dialog>
          <Modal.Header>
            <Modal.Heading className="wg-display text-2xl font-semibold">{t("title")}</Modal.Heading>
          </Modal.Header>
          <Modal.Body className="flex flex-col gap-4">
            <p className="text-sm text-pretty text-muted">{t("body")}</p>
            <p className="text-sm text-pretty">{t(carried ? "next" : "nextEmpty")}</p>
            {carried?.kind === "quotation" && (
              <div role="group" aria-label={t("carriedQuotation")} className="rounded-xl bg-default p-4 text-sm">
                <p className="text-muted">{t("carriedQuotation")}</p>
                <p className="mt-2">{carried.service}</p>
                <p className="mt-2 text-xs text-muted">{t("quotationPriced")}</p>
              </div>
            )}
            {carried?.kind === "booking" && (
              <div
                role="group"
                aria-label={carried.size.picked ? t("carried", { size: carried.size.name }) : t("carriedNoSize")}
                className="rounded-xl bg-default p-4 text-sm"
              >
                <SizeLine size={carried.size} href={sectionHref("#size", page)} onChange={onClose} />
                <ul className="mt-2 flex flex-col gap-1.5">
                  {carried.lines.map((line) => (
                    <li key={line.key}>
                      <p>{line.name}</p>
                      <p className="text-xs text-muted">{line.services}</p>
                    </li>
                  ))}
                </ul>
                <p className="wg-display mt-2 text-lg font-semibold tabular-nums">
                  {t("estimate", { total: carried.estimate })}
                </p>
                <p className="text-xs text-muted">{tTray("confirmed")}</p>
              </div>
            )}
            {deposit && carried?.kind !== "quotation" && (
              <p className="text-sm text-pretty">
                {deposit}{" "}
                <a href="/booking-terms" className="font-semibold underline underline-offset-4">
                  {t("terms")}
                </a>
              </p>
            )}
          </Modal.Body>
          <Modal.Footer className="flex flex-col gap-2 sm:flex-row-reverse">
            <a href={href} className={`${buttonVariants({ variant: "primary" })} sm:flex-1`}>
              {t("continue")}
            </a>
            <Button variant="ghost" onPress={onClose}>
              {t("notNow")}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
