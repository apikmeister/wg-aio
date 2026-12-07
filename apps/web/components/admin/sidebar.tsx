"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { usesCamera } from "@/lib/camera";
import { DEMO_LINKS, isGroup, sidebarFor } from "@/lib/nav";
import type { NavLink, StaffRole } from "@/lib/nav";

type Props = { role: StaffRole; demoMode: boolean; rootOrigin: string; footer?: ReactNode };

export function Sidebar({ role, demoMode, rootOrigin, footer }: Props) {
  const t = useTranslations("nav");
  const tDemo = useTranslations("demo");
  const pathname = usePathname();

  const item = (l: NavLink) => {
    const active = l.href === "/" ? pathname === "/" : pathname === l.href || pathname.startsWith(`${l.href}/`);
    const props = {
      href: l.href,
      "aria-current": active ? ("page" as const) : undefined,
      className:
        "block rounded-[calc(var(--radius)*0.75)] px-3 py-2 text-sm text-foreground/80 hover:bg-default hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent-foreground",
    };
    return (
      <li key={l.href + l.label}>
        {/* a camera page needs its own page load to get the camera policy */}
        {usesCamera("admin", l.href) ? <a {...props}>{t(l.label)}</a> : <Link {...props}>{t(l.label)}</Link>}
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col gap-4">
      <nav aria-label={t("main")} className="flex-1">
        <ul className="flex flex-col gap-0.5">
          {sidebarFor(role).map((e) =>
            isGroup(e) ? (
              <li key={e.label} className="mt-1">
                <h3 className="px-3 pt-2 pb-1 text-xs font-semibold text-muted">{t(e.label)}</h3>
                <ul className="flex flex-col gap-0.5">{e.items.map(item)}</ul>
              </li>
            ) : (
              item(e)
            ),
          )}
        </ul>
      </nav>

      {demoMode && (
        <nav aria-label={tDemo("linksTitle")} className="border-t border-separator pt-3">
          <ul className="flex flex-col gap-0.5">
            {DEMO_LINKS.map((l) => (
              <li key={l.href}>
                <a
                  href={`${rootOrigin}${l.href}`}
                  className="block rounded-[calc(var(--radius)*0.75)] px-3 py-1.5 text-sm text-muted hover:bg-default hover:text-foreground"
                >
                  {t(l.label)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {footer && <div className="border-t border-separator pt-3">{footer}</div>}
    </div>
  );
}
