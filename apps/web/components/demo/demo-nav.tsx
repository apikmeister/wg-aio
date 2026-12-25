"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { DEMO_LINKS } from "@/lib/nav";

const isCurrent = (href: string, path: string) =>
  href === "/demo" ? path === "/demo" : path === href || path.startsWith(`${href}/`);

export function DemoNav() {
  const t = useTranslations("nav");
  const tDemo = useTranslations("demo");
  const pathname = usePathname();
  const current = useRef<HTMLAnchorElement>(null);

  // on a phone the row scrolls, so bring the current page into view
  useEffect(() => {
    current.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [pathname]);

  return (
    <nav aria-label={tDemo("linksTitle")} className="mx-auto max-w-5xl">
      <ul className="flex gap-1 overflow-x-auto px-4 pt-1 pb-2 [scrollbar-width:none]">
        {DEMO_LINKS.map((l) => {
          const here = isCurrent(l.href, pathname);
          return (
            <li key={l.href} className="shrink-0">
              <Link
                href={l.href}
                ref={here ? current : undefined}
                aria-current={here ? "page" : undefined}
                className="inline-flex items-center rounded-[calc(var(--radius)*0.75)] px-3 py-1.5 text-sm whitespace-nowrap text-foreground/80 hover:bg-default hover:text-foreground aria-[current=page]:bg-foreground aria-[current=page]:font-semibold aria-[current=page]:text-background pointer-coarse:min-h-11"
              >
                {t(l.label)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
