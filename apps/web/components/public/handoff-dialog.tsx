"use client";

import { Button, Modal } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useTranslations } from "next-intl";
import { ChangeSize } from "@/components/public/estimate-tray";
import type { EstimateLine } from "@/components/public/estimate-tray";

export type Carried =
  { kind: "booking"; size: string; lines: EstimateLine[]; estimate: string } | { kind: "quote"; service: string };

export function HandoffDialog({
  isOpen,
  onClose,
  href,
  carried,
}: {
  isOpen: boolean;
  onClose: () => void;
  href: string;
  carried: Carried | null;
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
            {carried?.kind === "quote" && (
              <div role="group" aria-label={t("carriedQuote")} className="rounded-xl bg-default p-4 text-sm">
                <p className="text-muted">{t("carriedQuote")}</p>
                <p className="mt-2">{carried.service}</p>
                <p className="mt-2 text-xs text-muted">{t("quoted")}</p>
              </div>
            )}
            {carried?.kind === "booking" && (
              <div
                role="group"
                aria-label={t("carried", { size: carried.size })}
                className="rounded-xl bg-default p-4 text-sm"
              >
                <p className="text-muted">
                  <span>{tTray("size", { size: carried.size })}</span> · <ChangeSize onPress={onClose} />
                </p>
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
