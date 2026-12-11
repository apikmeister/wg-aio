"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { Bell } from "@/components/club/notifications";
import { Wordmark } from "@/components/wordmark";

const LINKS = [
  { href: "/", label: "home" },
  { href: "/book", label: "book" },
  { href: "/garage", label: "garage" },
  { href: "/rewards", label: "rewards" },
  { href: "/quotes", label: "quotations" },
] as const;

// booking, paying, asking for a Quotation and adding a Vehicle are one task each, so they get a way back instead of the tabs
const inFlow = (path: string) =>
  path === "/book" || path === "/quotes/new" || path === "/garage/new" || path.startsWith("/pay/");

// pages that sit under a tab without living at its path
const PARENT_TAB: Record<string, { href: string; label: "backToRewards" }> = {
  "/vouchers": { href: "/rewards", label: "backToRewards" },
};

const isCurrent = (path: string, href: string) =>
  path === href || (href !== "/" && path.startsWith(`${href}/`)) || PARENT_TAB[path]?.href === href;

const BACK_HOME = ["/points", "/tier", "/notifications", "/referral", "/profile"];

// back to the Garage or the parent tab, else Home
const backFrom = (path: string) =>
  path.startsWith("/garage/")
    ? ({ href: "/garage", label: "backToGarage" } as const)
    : (PARENT_TAB[path] ??
      (inFlow(path) || path.startsWith("/bookings/") || BACK_HOME.includes(path)
        ? ({ href: "/", label: "back" } as const)
        : null));

// the same on every page; theme and language live on the Profile
export function ClubHeader() {
  const t = useTranslations();
  const path = usePathname();
  return (
    <header className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <Wordmark name={t("app.club")} />
        <div className="flex shrink-0 items-center gap-1">
          <Bell />
          <Link
            href="/profile"
            aria-label={t("club.nav.profile")}
            aria-current={path === "/profile" ? "page" : undefined}
            className={buttonVariants({ variant: "ghost", size: "sm", isIconOnly: true })}
          >
            <PersonIcon />
          </Link>
        </div>
      </div>
      <ClubBackLink />
    </header>
  );
}

function PersonIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  );
}

export function ClubBackLink() {
  const t = useTranslations("club.nav");
  const back = backFrom(usePathname());
  if (!back) return null;
  return (
    <Link href={back.href} className="text-sm font-semibold underline-offset-4 hover:underline">
      ← {t(back.label)}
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
      <ul className="grid grid-cols-5">
        {LINKS.map(({ href, label }) => (
          <li key={href} className="min-w-0">
            <Link
              href={href}
              aria-current={isCurrent(path, href) ? "page" : undefined}
              className="flex justify-center px-0.5 py-3 text-center text-xs font-semibold [overflow-wrap:anywhere] text-muted sm:text-sm aria-[current=page]:text-foreground aria-[current=page]:underline aria-[current=page]:decoration-accent aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8"
            >
              {t(label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
