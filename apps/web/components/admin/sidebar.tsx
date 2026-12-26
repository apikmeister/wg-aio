"use client";

import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Chip } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { usesCamera } from "@/lib/camera";
import { isGroup, navFor, PROFILE } from "@/lib/nav";
import type { NavLink, StaffRole } from "@/lib/nav";
import { useWaitingApprovals, waitingText } from "./waiting";
import type { Waiting } from "./waiting";

type Props = { role: StaffRole; footer?: ReactNode };

export function Sidebar({ role, footer }: Props) {
  const t = useTranslations("nav");
  const locale = useLocale();
  const pathname = usePathname();
  const entries = navFor(role);
  // the panel is drawn twice, in the drawer and the sidebar
  const uid = useId();
  const list = useRef<HTMLElement>(null);
  // a long list opens on the page you're on, and again if the list gets shorter
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    const watch = new ResizeObserver(() => {
      const here = box.querySelector<HTMLElement>('[aria-current="page"]');
      if (!here) return;
      const [frame, row] = [box.getBoundingClientRect(), here.getBoundingClientRect()];
      if (row.top < frame.top) box.scrollTop -= frame.top - row.top + 8;
      else if (row.bottom > frame.bottom - 24) box.scrollTop += row.bottom - frame.bottom + 32;
    });
    watch.observe(box);
    return () => watch.disconnect();
  }, [pathname]);
  const waiting = useWaitingApprovals(entries.some((e) => isGroup(e) && e.label === "approvals"));
  const counts: Record<string, Waiting | undefined> = {
    "/refunds": waiting.refunds,
    "/adjustments": waiting.adjustments,
  };

  const isActive = (l: NavLink) =>
    l.href === "/" ? pathname === "/" : pathname === l.href || pathname.startsWith(`${l.href}/`);

  const item = (l: NavLink) => {
    const active = isActive(l);
    const count = counts[l.href];
    const props = {
      href: l.href,
      "aria-current": active ? ("page" as const) : undefined,
      className:
        "flex items-center justify-between gap-2 rounded-[calc(var(--radius)*0.75)] px-3 py-3 text-sm lg:py-1.5 text-foreground/80 hover:bg-default hover:text-foreground aria-[current=page]:bg-foreground aria-[current=page]:font-semibold aria-[current=page]:text-background",
    };
    const text = (
      <>
        {t(l.label)}{" "}
        {count && count.count > 0 && (
          <Chip
            size="sm"
            variant="soft"
            color="warning"
            className={`shrink-0 tabular-nums ${active ? "bg-accent-foreground text-accent" : ""}`}
          >
            <span aria-hidden="true">{waitingText(count, locale)}</span>
            <span className="sr-only">{t("waiting", { count: waitingText(count, locale) })}</span>
          </Chip>
        )}
      </>
    );
    return (
      <li key={l.href + l.label}>
        {/* a camera page needs its own page load to get the camera policy */}
        {usesCamera("admin", l.href) ? <a {...props}>{text}</a> : <Link {...props}>{text}</Link>}
      </li>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 lg:gap-0">
      <nav ref={list} aria-label={t("main")} className="min-h-0 flex-1 lg:overflow-y-auto">
        <ul className="flex flex-col gap-0.5">
          {entries.map((e) =>
            !isGroup(e) ? (
              item(e)
            ) : e.label === "admin" ? (
              // the rarer pages, folded away unless one is open
              <li key={e.label} className="mt-1">
                <details open={e.items.some(isActive) || undefined} className="group/admin">
                  <summary className="flex cursor-pointer list-none items-center justify-between rounded-[calc(var(--radius)*0.75)] px-3 py-3 text-xs font-semibold text-muted hover:bg-default lg:py-2 [&::-webkit-details-marker]:hidden">
                    <span data-nav-group>{t(e.label)}</span>
                    <svg
                      aria-hidden
                      viewBox="0 0 12 12"
                      className="size-3 transition-transform group-open/admin:rotate-180"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                    >
                      <path d="M3 4.5 6 7.5 9 4.5" />
                    </svg>
                  </summary>
                  <ul className="flex flex-col gap-0.5">{e.items.map(item)}</ul>
                </details>
              </li>
            ) : (
              <li key={e.label} className="mt-1">
                <p id={`${uid}-${e.label}`} data-nav-group className="px-3 pt-2 pb-1 text-xs font-semibold text-muted">
                  {t(e.label)}
                </p>
                <ul aria-labelledby={`${uid}-${e.label}`} className="flex flex-col gap-0.5">
                  {e.items.map(item)}
                </ul>
              </li>
            ),
          )}
        </ul>
        {/* fades out what's below the fold, and is just space once scrolled to the end */}
        <div
          aria-hidden
          className="pointer-events-none sticky bottom-0 hidden h-6 bg-linear-to-t from-surface lg:block"
        />
      </nav>

      {/* the person's own things sit apart from the work */}
      <div className="flex shrink-0 flex-col gap-0.5 border-t border-separator pt-2">
        <ul>{item(PROFILE)}</ul>
        {footer}
      </div>
    </div>
  );
}
