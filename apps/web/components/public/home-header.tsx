"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Modal } from "@heroui/react";
import { useTranslations } from "next-intl";
import { ArrowUpRight } from "@/components/arrow-up-right";
import { LanguageSelect } from "@/components/language-select";
import { CloseIcon, MenuIcon } from "@/components/public/icons";
import { SectionLinks } from "@/components/public/section-links";
import { Wordmark } from "@/components/wordmark";

// quieter than Book: gold is for the main action
const ghostRound = "size-11 rounded-full border border-white/25 bg-transparent text-white hover:border-white/60";

// pinned once the header's own spot at the top has scrolled out of view
function usePinned() {
  const spot = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    const el = spot.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver(([entry]) => setPinned(!entry?.isIntersecting));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return { spot, pinned };
}

export function HomeHeader({ onClub }: { onClub: () => void }) {
  const t = useTranslations("public.nav");
  const tApp = useTranslations("app");
  const [menu, setMenu] = useState(false);
  const { spot, pinned } = usePinned();
  return (
    <>
      <div ref={spot} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-28 md:h-36" />
      <header
        data-pinned={pinned || undefined}
        className={`wg-home-header flex items-center gap-2 ${
          pinned
            ? "fixed inset-x-0 top-0 z-30 border-b border-white/10 bg-background/95 px-4 py-2 backdrop-blur md:px-8"
            : "absolute inset-x-2 top-2 z-10 p-4 md:inset-x-3 md:top-3 md:p-8"
        }`}
      >
        <a href="#top" className="mr-auto inline-flex min-w-0 items-center pointer-coarse:min-h-11">
          <Wordmark name={tApp("root")} onDark />
        </a>
        <nav aria-label={t("main")} className="mr-4 hidden items-center gap-6 text-sm text-white/75 lg:flex">
          <SectionLinks className="transition-colors hover:text-white" onClub={onClub} />
        </nav>
        <Button variant="primary" className="h-11 md:h-11" onPress={onClub}>
          {t("book")}
        </Button>
        <Button
          isIconOnly
          className={ghostRound}
          aria-label={t("menu")}
          aria-haspopup="dialog"
          aria-expanded={menu}
          onPress={() => setMenu(true)}
        >
          <MenuIcon />
        </Button>
        <FullScreenMenu isOpen={menu} onClose={() => setMenu(false)} onClub={onClub} />
      </header>
    </>
  );
}

function FullScreenMenu({ isOpen, onClose, onClub }: { isOpen: boolean; onClose: () => void; onClub: () => void }) {
  const t = useTranslations("public.nav");
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Modal.Container size="full">
        <Modal.Dialog aria-label={t("menu")} className="overflow-y-auto rounded-none bg-background p-6 md:p-11">
          <Button isIconOnly className={`${ghostRound} ml-auto shrink-0`} aria-label={t("closeMenu")} onPress={onClose}>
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
