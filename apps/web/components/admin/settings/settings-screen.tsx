"use client";

import { useId } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AREAS, AREA_GROUPS } from "./area";
import type { AreaKey } from "./area";

type Group = (typeof AREA_GROUPS)[number];

// every area has its own page; this one only points the way, a short list per group
export function SettingsScreen() {
  const t = useTranslations("settings");
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <nav aria-label={t("areasNav")} className="flex flex-col gap-6">
        {AREA_GROUPS.map((group) => (
          <AreaGroup key={group} group={group} areas={AREAS.filter((a) => a.group === group)} />
        ))}
      </nav>
    </div>
  );
}

function AreaGroup({ group, areas }: { group: Group; areas: readonly { key: AreaKey; href: string }[] }) {
  const t = useTranslations("settings");
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="wg-display text-lg font-bold">
        {t(`groups.${group}`)}
      </h2>
      <ul className="divide-y divide-separator overflow-hidden rounded-[var(--radius)] border border-border bg-surface">
        {areas.map(({ key, href, ...area }) => (
          <li key={key}>
            <Link
              href={href}
              className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-default focus-visible:bg-default focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-semibold">{t(`areas.${key}.title`)}</span>
                <span className="text-sm text-muted">{t(`areas.${key}.lead`)}</span>
                {"password" in area && <span className="text-xs font-medium">{t("needsPassword")}</span>}
              </span>
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                aria-hidden
                className="shrink-0 text-muted"
              >
                <path d="m9 6 6 6-6 6" />
              </svg>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
