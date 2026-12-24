"use client";

import { useState } from "react";
import { Button, Modal } from "@heroui/react";
import { useTranslations } from "next-intl";
import { ArrowUpRight } from "@/components/arrow-up-right";
import { LanguageSelect } from "@/components/language-select";
import { CloseIcon, MenuIcon } from "@/components/public/icons";
import { SectionLinks } from "@/components/public/section-links";
import { Wordmark } from "@/components/wordmark";

const whiteSquare = "size-11 rounded-[14px] bg-white text-black";

export function HomeHeader({ onClub }: { onClub: () => void }) {
  const t = useTranslations("public.nav");
  const tApp = useTranslations("app");
  const [menu, setMenu] = useState(false);
  return (
    <header className="absolute inset-x-2 top-2 z-10 flex items-center gap-2 p-4 md:inset-x-3 md:top-3 md:p-8">
      <a href="#top" className="mr-auto inline-flex min-w-0 items-center pointer-coarse:min-h-11">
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
            <SectionLinks
              className="wg-display flex min-h-16 w-full items-center justify-between gap-4 border-b border-white/10 py-3 text-left text-3xl font-semibold transition-colors hover:text-accent md:min-h-24 md:text-5xl"
              clubClassName="text-accent"
              icon={<ArrowUpRight />}
              onSection={onClose}
              onClub={() => {
                onClose();
                onClub();
              }}
            />
          </nav>
          <div className="mx-auto mt-auto w-full max-w-4xl">
            <LanguageSelect />
          </div>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
