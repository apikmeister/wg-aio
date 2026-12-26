"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Button } from "@heroui/react";
import { useTranslations } from "next-intl";
import { LanguageSelect } from "@/components/language-select";
import { CloseIcon, MenuIcon } from "@/components/public/icons";
import { SavedLink } from "@/components/public/save-car";
import { SectionLinks } from "@/components/public/section-links";
import { ThemeToggle } from "@/components/theme";
import { Wordmark } from "@/components/wordmark";
import { CARS_HREF } from "@/lib/public-site";

// every public page's header, the home page's too
export function SiteHeader({ onClub, home = false }: { onClub: () => void; home?: boolean }) {
  const t = useTranslations("public.nav");
  const tApp = useTranslations("app");
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      setMenu(false);
      menuButton.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menu]);
  // a car for sale belongs to Wheelersgate Automotives, everything else to WG Detailing
  const cars = usePathname().startsWith("/cars");
  // on the home page the sections are right here
  const page = home ? "" : "/";
  const openClub = () => {
    setMenu(false);
    onClub();
  };

  return (
    <header className="wg-site-header sticky top-0 z-30 border-b border-separator bg-background/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 md:px-6">
        <a href={cars ? CARS_HREF : "/"} className="inline-flex min-w-0 items-center pointer-coarse:min-h-11">
          <Wordmark
            name={tApp(cars ? "automotives" : "root")}
            marks={[cars ? "wheelersgate" : "detailing"]}
            long={cars}
          />
        </a>
        <nav aria-label={t("main")} className="hidden items-center gap-6 text-sm text-muted lg:flex">
          <SectionLinks page={page} className="transition-colors hover:text-foreground" onClub={openClub} />
        </nav>
        <div className="ml-auto flex items-center gap-1">
          {cars && <SavedLink />}
          <div className="hidden lg:block">
            <LanguageSelect compact />
          </div>
          <ThemeToggle />
          {/* a car for sale is asked about on its own page, not booked */}
          {!cars && (
            <Button variant="primary" className="ml-1 h-11 md:h-10" onPress={openClub}>
              {t("book")}
            </Button>
          )}
          <Button
            ref={menuButton}
            size="sm"
            variant="ghost"
            isIconOnly
            className="lg:hidden"
            aria-label={t("menu")}
            aria-expanded={menu}
            aria-controls="phone-menu"
            onPress={() => setMenu((open) => !open)}
          >
            {menu ? <CloseIcon /> : <MenuIcon />}
          </Button>
        </div>
      </div>
      {menu && (
        <nav id="phone-menu" aria-label={t("menu")} className="border-t border-separator px-4 pt-2 pb-4 lg:hidden">
          <SectionLinks
            page={page}
            className="flex h-11 w-full items-center border-b border-separator text-sm"
            onSection={() => setMenu(false)}
            onClub={openClub}
          />
          <div className="mt-3">
            <LanguageSelect compact />
          </div>
        </nav>
      )}
    </header>
  );
}
