"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { usePathname, useSearchParams } from "next/navigation";
import { Bell } from "@/components/club/notifications";
import { Wordmark } from "@/components/wordmark";
import { isUuid } from "@/lib/uuid";

const LINKS = [
  { href: "/", label: "home", icon: HomeIcon },
  { href: "/book", label: "book", icon: CalendarIcon },
  { href: "/garage", label: "garage", icon: CarIcon },
  { href: "/rewards", label: "rewards", icon: GiftIcon },
  { href: "/quotes", label: "quotations", icon: QuoteIcon },
] as const;

// booking, paying, asking for a Quotation and adding a Vehicle are one task each, so they get a way back instead of the tabs
const inFlow = (path: string) =>
  path === "/book" || path === "/quotes/new" || path === "/garage/new" || path.startsWith("/pay/");

const TO_REWARDS = { href: "/rewards", label: "backToRewards" } as const;

// pages that sit under a tab without living at its path: Points, Tier, Vouchers and Referrals all hang off Rewards
const PARENT_TAB: Record<string, { href: string; label: "backToRewards" }> = {
  "/vouchers": TO_REWARDS,
  "/points": TO_REWARDS,
  "/tier": TO_REWARDS,
  "/referral": TO_REWARDS,
};

// a Job belongs to a car, so it counts as part of the Garage
const tabOf = (path: string) => (path.startsWith("/jobs/") ? "/garage" : PARENT_TAB[path]?.href);

const isCurrent = (path: string, href: string) =>
  path === href || (href !== "/" && path.startsWith(`${href}/`)) || tabOf(path) === href;

const BACK_HOME = ["/notifications", "/profile"];

type Back = {
  href: string;
  label: "back" | "backToGarage" | "backToRewards" | "backToQuotations" | "backToVehicle";
};

// up to the page above, else Home
function backFrom(path: string, params: Pick<URLSearchParams, "get">): Back | null {
  const vehicle = params.get("vehicle");
  if (path === "/book" && params.get("from") === "garage") return { href: "/garage", label: "backToGarage" };
  if (path === "/book" && params.get("from") === "home") return { href: "/", label: "back" };
  if (path === "/book" && vehicle && isUuid(vehicle)) return { href: `/garage/${vehicle}`, label: "backToVehicle" };
  if (path === "/quotes/new") return { href: "/quotes", label: "backToQuotations" };
  if (path.startsWith("/garage/") || path.startsWith("/jobs/")) return { href: "/garage", label: "backToGarage" };
  const tab = PARENT_TAB[path];
  if (tab) return tab;
  if (inFlow(path) || path.startsWith("/bookings/") || BACK_HOME.includes(path)) return { href: "/", label: "back" };
  return null;
}

// the same on every page; theme and language live on the Profile
export function ClubHeader() {
  const t = useTranslations();
  const path = usePathname();
  return (
    <header className="px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <Wordmark name={t("app.club")} />
        <ClubNav />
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
    </header>
  );
}

// the pages with enough on them to use a laptop's width; the rest stay easy to read
const WIDE = ["/", "/garage", "/rewards"];

export function ClubMain({ children }: { children: ReactNode }) {
  const column = WIDE.includes(usePathname()) ? "" : "md:mx-auto md:w-full md:max-w-2xl";
  return (
    <>
      <div className={`flex flex-col px-4 empty:hidden ${column}`}>
        <ClubBackLink />
      </div>
      <main id="main" tabIndex={-1} className={`flex flex-1 flex-col gap-5 px-4 pb-6 md:pt-2 ${column}`}>
        {children}
      </main>
    </>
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
  const back = backFrom(usePathname(), useSearchParams());
  if (!back) return null;
  return (
    <Link
      href={back.href}
      className="inline-flex min-h-11 items-center self-start text-sm font-semibold underline-offset-4 hover:underline"
    >
      ← {t(back.label)}
    </Link>
  );
}

// the foot of the screen on a phone, the header from a tablet up
export function ClubNav() {
  const t = useTranslations("club.nav");
  const path = usePathname();
  if (inFlow(path)) return null;
  return (
    <nav
      aria-label={t("label")}
      className="wg-bottom-bar fixed inset-x-0 z-20 mx-auto max-w-md border-t border-separator bg-background md:static md:mx-0 md:max-w-none md:border-0 md:pb-0!"
    >
      <ul className="grid grid-cols-5 md:flex md:gap-1">
        {LINKS.map(({ href, label, icon: Icon }) => (
          <li key={href} className="min-w-0">
            <Link
              href={href}
              aria-current={isCurrent(path, href) ? "page" : undefined}
              className="group flex min-h-14 flex-col items-center justify-center gap-1 px-0.5 pt-1.5 text-center text-xs font-semibold [overflow-wrap:anywhere] text-muted aria-[current=page]:font-bold aria-[current=page]:text-foreground md:min-h-11 md:flex-row md:rounded-full md:px-3 md:py-0 md:text-sm md:whitespace-nowrap md:hover:text-foreground md:aria-[current=page]:bg-foreground md:aria-[current=page]:text-background lg:px-3.5"
            >
              <span className="grid h-7 w-12 place-items-center rounded-full group-aria-[current=page]:bg-foreground group-aria-[current=page]:text-background md:hidden lg:grid lg:size-auto">
                <Icon />
              </span>
              {t(label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const tabIcon = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

function HomeIcon() {
  return (
    <svg {...tabIcon}>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V21h14V9.5" />
      <path d="M10 21v-6h4v6" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg {...tabIcon}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

function CarIcon() {
  return (
    <svg {...tabIcon}>
      <path d="M5 16V12l2-5h10l2 5v4" />
      <path d="M3 16h18v3H3z" />
      <circle cx="7.5" cy="19" r="1.5" />
      <circle cx="16.5" cy="19" r="1.5" />
      <path d="M5 12h14" />
    </svg>
  );
}

function GiftIcon() {
  return (
    <svg {...tabIcon}>
      <rect x="3" y="8" width="18" height="4" rx="1" />
      <path d="M5 12v9h14v-9M12 8v13" />
      <path d="M12 8c-2.5 0-4.5-1-4.5-2.5S9.5 3 12 8c2.5-5 4.5-4 4.5-2.5S14.5 8 12 8Z" />
    </svg>
  );
}

function QuoteIcon() {
  return (
    <svg {...tabIcon}>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M14 3v5h5M9 13h7M9 17h5" />
    </svg>
  );
}
