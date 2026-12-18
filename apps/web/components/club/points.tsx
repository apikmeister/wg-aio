"use client";

import { useId } from "react";
import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Section, dividedList, heroCard, panelCard } from "@/components/club/parts";
import { QueryState } from "@/components/problem-state";
import { CardsSkeleton, EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import type { ClubPoints } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatSignedCount } from "@/lib/format";

export function PointsScreen() {
  const t = useTranslations("club.points");
  const tStates = useTranslations("states");
  const points = useQuery({ queryKey: ["club", "points"], queryFn: () => dataOrThrow(api.GET("/api/club/points")) });

  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {points.data ? (
        <>
          <Balance points={points.data} />
          <Debt points={points.data} />
          <Pending points={points.data} />
          <OnHold points={points.data} />
          <Expiring points={points.data} />
          <History points={points.data} />
        </>
      ) : (
        <QueryState
          query={points}
          skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-32", "h-24", "h-64"]} />}
        />
      )}
    </>
  );
}

function Balance({ points }: { points: ClubPoints }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  const id = useId();
  const balance = points.balance < 0 ? formatSignedCount(points.balance, locale) : formatCount(points.balance, locale);
  return (
    <section aria-labelledby={id} className={`${heroCard} border border-border`}>
      <h2 id={id} className="text-sm font-semibold text-muted">
        {t("spendable")}
      </h2>
      <p className="wg-display text-4xl font-bold tabular-nums">{formatCount(points.spendable, locale)}</p>
      <p className="text-sm text-muted">{t("balance", { points: balance })}</p>
    </section>
  );
}

function Debt({ points }: { points: ClubPoints }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  const id = useId();
  if (points.debt === 0) return null;
  return (
    <section aria-labelledby={id} className={`${panelCard} border border-danger/50`}>
      <h2 id={id} className="wg-display font-semibold text-danger">
        {t("debtTitle")}
      </h2>
      <p className="text-sm">{t("debt", { points: formatCount(points.debt, locale) })}</p>
    </section>
  );
}

function Pending({ points }: { points: ClubPoints }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  if (points.pending.length === 0) return null;
  return (
    <Section title={t("pendingTitle")}>
      <div className={`${panelCard} border border-border`}>
        <ul className="flex flex-col gap-1">
          {points.pending.map((p) => (
            <li key={p.availableAt} className="font-semibold">
              {t("pendingLine", {
                points: formatCount(p.points, locale),
                date: formatMyt(p.availableAt, locale, "date"),
              })}
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">{t("pendingBody")}</p>
      </div>
    </Section>
  );
}

// held for a payment still open, or frozen while a refund waits for the Owner
function OnHold({ points }: { points: ClubPoints }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  if (points.onHold === 0 && points.frozen === 0) return null;
  return (
    <Section title={t("onHoldTitle")}>
      <ul className={`${panelCard} border border-border`}>
        {points.onHold > 0 && <li>{t("held.payment", { points: formatCount(points.onHold, locale) })}</li>}
        {points.frozen > 0 && <li>{t("held.refund_request", { points: formatCount(points.frozen, locale) })}</li>}
      </ul>
    </Section>
  );
}

function Expiring({ points }: { points: ClubPoints }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  if (points.expiringSoon.length === 0) return null;
  return (
    <Section title={t("expiringTitle")}>
      <div className={`${panelCard} border border-warning/50`}>
        <ul className="flex flex-col gap-1">
          {points.expiringSoon.map((p) => (
            <li key={p.expiresAt}>
              {t("expiring", { points: formatCount(p.points, locale), date: formatMyt(p.expiresAt, locale, "date") })}
            </li>
          ))}
        </ul>
        <Link href="/rewards" className={`${buttonVariants({ variant: "secondary", size: "sm" })} self-start`}>
          {t("spendThem")}
        </Link>
      </div>
    </Section>
  );
}

function History({ points }: { points: ClubPoints }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  return (
    <Section title={t("historyTitle")}>
      {points.movements.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <ul className={dividedList}>
          {points.movements.map((m) => (
            <li key={m.id} className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                {/* worded by the server in the Customer's message language */}
                <span lang={points.language} className="font-semibold break-words">
                  {m.label}
                </span>
                <span className="text-xs text-muted">
                  {m.company.name} · {formatMyt(m.at, locale, "date")}
                </span>
              </div>
              <span className={`wg-display shrink-0 font-bold tabular-nums ${m.points < 0 ? "text-muted" : ""}`}>
                {formatSignedCount(m.points, locale)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
