"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Chip, Skeleton } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowUpRight,
  Section,
  TierOutlook,
  coverLink,
  dividedList,
  heroCard,
  panelCard,
} from "@/components/club/parts";
import { QueryState } from "@/components/problem-state";
import { CardsSkeleton, EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { useTier } from "@/lib/club";
import type { ClubPoints, ClubTier } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatSignedCount } from "@/lib/format";

// a balance can be below zero, shown with a real minus sign
const formatBalance = (n: number, locale: string) => (n < 0 ? formatSignedCount(n, locale) : formatCount(n, locale));

export function PointsScreen() {
  const t = useTranslations("club.points");
  const tStates = useTranslations("states");
  const points = useQuery({ queryKey: ["club", "points"], queryFn: () => dataOrThrow(api.GET("/api/club/points")) });
  const tier = useTier();

  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {points.data ? (
        <>
          <Balance points={points.data} />
          <TierCard tier={tier.data} loading={tier.isPending} />
          <Pending points={points.data} />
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

// a yellow marker behind the word in light, yellow text in dark, so it stays readable in both
const marker = {
  hi: (chunks: ReactNode) => (
    <span className="rounded-md bg-accent px-1 text-accent-foreground dark:bg-transparent dark:px-0 dark:text-accent">
      {chunks}
    </span>
  ),
};

function Balance({ points }: { points: ClubPoints }) {
  const t = useTranslations("club.points");
  const tHome = useTranslations("club.home");
  const locale = useLocale();
  const id = useId();
  const soonest = points.expiringSoon[0];
  return (
    <section aria-labelledby={id} className={`${heroCard} border border-border`}>
      <h2 id={id} className="wg-display font-semibold">
        {t.rich("spendable", marker)}
      </h2>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="wg-display text-5xl leading-none font-bold tabular-nums">
          {formatCount(points.spendable, locale)}
        </span>
        <span className="font-semibold">{t("title")}</span>
      </p>
      {soonest && (
        <p className="text-sm text-muted">
          {t("expiring", {
            points: formatCount(soonest.points, locale),
            date: formatMyt(soonest.expiresAt, locale, "date"),
          })}
          {" · "}
          <SpendThem />
        </p>
      )}
      <BalanceChips points={points} />
      {points.debt > 0 && (
        <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-semibold text-danger-soft-foreground">
          {t("debtLine", { points: formatCount(points.debt, locale) })}
        </p>
      )}
      <Link href="/rewards" className={`${buttonVariants({ variant: "primary" })} w-full`}>
        {tHome("getRewards")}
        <ArrowUpRight />
      </Link>
    </section>
  );
}

function SpendThem() {
  const t = useTranslations("club.points");
  return (
    <Link href="/rewards" className="font-semibold whitespace-nowrap text-foreground underline underline-offset-4">
      {t("spendThem")}
    </Link>
  );
}

// what else is in the balance, one chip for each part that applies
function BalanceChips({ points }: { points: ClubPoints }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  const chips = [
    { key: "balance", points: points.balance, applies: points.balance !== points.spendable },
    { key: "pendingChip", points: points.pendingTotal, applies: points.pendingTotal > 0 },
    { key: "onHoldChip", points: points.onHold, applies: points.onHold > 0 },
    { key: "frozenChip", points: points.frozen, applies: points.frozen > 0 },
  ] as const;
  const shown = chips.filter((c) => c.applies);
  if (shown.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {shown.map((c) => (
        <li key={c.key}>
          <Chip size="sm" variant="soft">
            {t(c.key, { points: formatBalance(c.points, locale) })}
          </Chip>
        </li>
      ))}
    </ul>
  );
}

// the whole card opens the Tier page, also when the Tier itself can't be loaded
function TierCard({ tier, loading }: { tier: ClubTier | undefined; loading: boolean }) {
  const t = useTranslations("club");
  const locale = useLocale();
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${panelCard} relative border border-border`}>
      <div className="flex items-center gap-3">
        <h2 id={id} className={tier ? "sr-only" : "wg-display font-semibold"}>
          {t("tier.current")}
        </h2>
        {tier && (
          <>
            <Chip color="accent">{t(`tiers.${tier.tier}`)}</Chip>
            <p className="min-w-0 text-xs text-muted">
              {t("tier.qualifying", { points: formatCount(tier.qualifying, locale) })}
            </p>
          </>
        )}
        <Link
          href="/tier"
          aria-label={t("home.seeTier")}
          className={`${coverLink} ml-auto grid size-10 shrink-0 place-items-center rounded-full border border-field-border`}
        >
          <ArrowUpRight />
        </Link>
      </div>
      {loading && <Skeleton className="h-6 w-full rounded-[var(--radius)]" />}
      {tier && <TierOutlook tier={tier} />}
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
