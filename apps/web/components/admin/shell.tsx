"use client";

import { useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { Button } from "@heroui/react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { CloseIcon, MenuIcon } from "@/components/public/icons";
import { SignOutButton } from "@/components/sign-out-button";
import { ThemeToggle } from "@/components/theme";
import { Wordmark } from "@/components/wordmark";
import type { StaffRole } from "@/lib/nav";
import { Sidebar } from "./sidebar";

// the demo banner scrolls away, so at the top of the page it pushes the sidebar's foot off the screen
function subscribeBanner(changed: () => void) {
  const banner = document.querySelector(".wg-demo-banner");
  if (!banner) return () => {};
  const watch = new ResizeObserver(changed);
  watch.observe(banner);
  return () => watch.disconnect();
}
const bannerHeight = () => document.querySelector<HTMLElement>(".wg-demo-banner")?.offsetHeight ?? 0;

type Props = {
  role: StaffRole;
  displayName: string;
  children: ReactNode;
};

// laptop: a fixed sidebar; phone: a top bar that opens it as a drawer
export function AdminShell({ role, displayName, children }: Props) {
  const t = useTranslations();
  const pathname = usePathname();
  // remembers the page it was opened on, so navigating closes it
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const open = drawerPath === pathname;
  const banner = useSyncExternalStore(subscribeBanner, bannerHeight, () => 0);

  const panel = (
    <div className="flex h-full flex-col gap-4 p-3">
      <div className="flex flex-col gap-0.5 px-3 pt-1">
        <span className="hidden pb-2 lg:inline">
          <Wordmark name={t("app.admin")} marks={["detailing", "wheelersgate"]} />
        </span>
        <p className="truncate text-sm font-medium">{displayName}</p>
        <p className="text-xs text-muted">{t(`roles.${role}`)}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Sidebar
          role={role}
          footer={
            <div className="flex flex-col gap-0.5">
              <ThemeToggle withLabel />
              <SignOutButton site="admin" />
            </div>
          }
        />
        {/* fades out what's below the fold, and is just space once scrolled to the end */}
        <div aria-hidden className="pointer-events-none sticky bottom-0 h-6 bg-linear-to-t from-surface" />
      </div>
    </div>
  );

  return (
    <div className="flex flex-1">
      <aside
        className="sticky top-0 hidden h-dvh w-64 shrink-0 border-r border-separator bg-surface lg:block"
        style={{ paddingBottom: banner }}
      >
        {panel}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* the menu stays in reach on long lists, and opens where it is */}
        <div className="sticky top-0 z-30 lg:hidden">
          <header className="flex items-center justify-between gap-2 border-b border-separator bg-surface py-2 pr-1 pl-4">
            <Wordmark name={t("app.admin")} marks={["detailing", "wheelersgate"]} />
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={open}
              aria-controls="admin-drawer"
              onPress={() => setDrawerPath(open ? null : pathname)}
            >
              {open ? <CloseIcon /> : <MenuIcon />}
              {t(open ? "nav.closeMenu" : "nav.openMenu")}
            </Button>
          </header>
          {open && (
            <div
              id="admin-drawer"
              className="max-h-[calc(100dvh-3.75rem)] overflow-y-auto overscroll-contain border-b border-separator bg-surface"
            >
              {panel}
            </div>
          )}
        </div>
        <main className="flex w-full max-w-6xl flex-1 flex-col gap-4 px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
