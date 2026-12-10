"use client";

import { Button, Modal } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useTranslations } from "next-intl";
import { SizeLine } from "@/components/public/estimate-tray";
import type { EstimateLine, ShownSize } from "@/components/public/estimate-tray";

export type CarriedOver =
  | { kind: "booking"; size: ShownSize; lines: EstimateLine[]; estimate: string }
  | { kind: "quotation"; service: string };

export function HandoffDialog({
  isOpen,
  onClose,
  href,
  carried,
}: {
  isOpen: boolean;
  onClose: () => void;
  href: string;
  carried: CarriedOver | null;
}) {
  const t = useTranslations("public.handoff");
  const tTray = useTranslations("public.tray");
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
                <SizeLine size={carried.size} onChange={onClose} />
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
