"use client";

import { Button, Modal } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useTranslations } from "next-intl";

export type Carried = { size: string; services: string[]; estimate: string };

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
            {carried && (
              <div
                role="group"
                aria-label={t("carried", { size: carried.size })}
                className="rounded-xl bg-default p-4 text-sm"
              >
                <p className="text-muted">{t("carried", { size: carried.size })}</p>
                <p className="mt-1">{carried.services.join(" + ")}</p>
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
