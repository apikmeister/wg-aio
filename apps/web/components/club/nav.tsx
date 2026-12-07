"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "home" },
  { href: "/book", label: "book" },
  { href: "/garage", label: "garage" },
] as const;

// booking and paying are one task each, so they get a way back instead of the tabs
const inFlow = (path: string) => path === "/book" || path.startsWith("/pay/");

export function ClubBackLink() {
  const t = useTranslations("club.nav");
  if (!inFlow(usePathname())) return null;
  return (
    <Link href="/" className="text-sm font-semibold underline-offset-4 hover:underline">
      ← {t("back")}
    </Link>
  );
}

export function ClubBottomNav() {
  const t = useTranslations("club.nav");
  const path = usePathname();
  if (inFlow(path)) return null;
  return (
    <nav
      aria-label={t("label")}
      className="wg-bottom-bar sticky z-10 border-t border-separator bg-background/95 backdrop-blur"
    >
      <ul className="grid grid-cols-3">
        {LINKS.map(({ href, label }) => (
          <li key={href}>
            <Link
              href={href}
              aria-current={path === href ? "page" : undefined}
              className="flex justify-center py-3 text-sm font-semibold text-muted aria-[current=page]:text-foreground aria-[current=page]:underline aria-[current=page]:decoration-accent aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8"
            >
              {t(label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
