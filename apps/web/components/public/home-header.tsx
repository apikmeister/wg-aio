"use client";

import { useState } from "react";
import { Button, Modal } from "@heroui/react";
import { useTranslations } from "next-intl";
import { ArrowUpRight } from "@/components/arrow-up-right";
import { LanguageSelect } from "@/components/language-select";
import { CloseIcon, MenuIcon } from "@/components/public/icons";
import { Wordmark } from "@/components/wordmark";
import { HOME_SECTIONS } from "@/lib/public-site";

const whiteSquare = "size-11 rounded-[14px] bg-white text-black";

// laid over the hero photo; every section is a tap away in the menu
export function HomeHeader({ onClub }: { onClub: () => void }) {
  const t = useTranslations("public.nav");
  const tApp = useTranslations("app");
  const [menu, setMenu] = useState(false);
  return (
    <header className="absolute inset-x-2 top-2 z-10 flex items-center gap-2 p-4 md:inset-x-3 md:top-3 md:p-8">
      <a href="#top" className="mr-auto min-w-0">
        <Wordmark name={tApp("root")} />
      </a>
      <Button variant="primary" className="h-11 md:h-11" onPress={onClub}>
        {t("book")}
      </Button>
      <Button
        isIconOnly
        className={whiteSquare}
        aria-label={t("menu")}
        aria-haspopup="dialog"
        aria-expanded={menu}
        onPress={() => setMenu(true)}
      >
        <MenuIcon />
      </Button>
      <FullScreenMenu isOpen={menu} onClose={() => setMenu(false)} onClub={onClub} />
    </header>
  );
}

function FullScreenMenu({ isOpen, onClose, onClub }: { isOpen: boolean; onClose: () => void; onClub: () => void }) {
  const t = useTranslations("public.nav");
  const row =
    "wg-display flex min-h-16 w-full items-center justify-between gap-4 border-b border-white/10 py-3 text-left text-3xl font-semibold transition-colors hover:text-accent md:text-5xl md:min-h-24";
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Modal.Container size="full">
        <Modal.Dialog aria-label={t("menu")} className="overflow-y-auto rounded-none bg-background p-6 md:p-11">
          <Button
            isIconOnly
            className={`${whiteSquare} ml-auto shrink-0`}
            aria-label={t("closeMenu")}
            onPress={onClose}
          >
            <CloseIcon />
          </Button>
          <nav aria-label={t("main")} className="mx-auto my-8 w-full max-w-4xl">
            {HOME_SECTIONS.map(([href, key]) => (
              <a key={href} href={href} onClick={onClose} className={row}>
                {t(key)}
                <ArrowUpRight />
              </a>
            ))}
            <button
              type="button"
              onClick={() => {
                onClose();
                onClub();
              }}
              className={`${row} text-accent`}
            >
              {t("club")}
              <ArrowUpRight />
            </button>
          </nav>
          <div className="mx-auto mt-auto w-full max-w-4xl">
            <LanguageSelect />
          </div>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
