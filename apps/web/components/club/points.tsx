"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Chip, Disclosure, Skeleton } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUpRight, TierOutlook, coverLink, heroCard, panelCard } from "@/components/club/parts";
import { PointsHistory, SpendThem } from "@/components/club/points-history";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { CardsSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { useTier } from "@/lib/club";
import type { ClubPoints } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatBalance, formatCount } from "@/lib/format";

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
          <TierCard query={tier} />
          <PointsHistory points={points.data} />
          <HowPointsWork />
        </>
      ) : (
        <QueryState
          query={points}
          skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-64", "h-28", "h-64"]} />}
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
          <Chip size="sm">{t(c.key, { points: formatBalance(c.points, locale) })}</Chip>
        </li>
      ))}
    </ul>
  );
}

// the whole card opens the Tier page, also when the Tier itself can't be loaded
function TierCard({ query }: { query: ReturnType<typeof useTier> }) {
  const tier = query.data;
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
            <Chip>{t(`tiers.${tier.tier}`)}</Chip>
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
      {query.isPending && <Skeleton className="h-6 w-full rounded-[var(--radius)]" />}
      {tier ? (
        <TierOutlook tier={tier} />
      ) : (
        // above the card's link, so the retry can be pressed
        <div className="relative z-1 empty:hidden">
          <ScreenProblem error={query.error} messages="club.tier" onRetry={() => void query.refetch()} />
        </div>
      )}
    </section>
  );
}

// closed until asked for: it helps once, then stays out of the way
function HowPointsWork() {
  const t = useTranslations("club.points.how");
  return (
    <Disclosure>
      <Disclosure.Heading level={2}>
        <Disclosure.Trigger className="flex items-center gap-2 py-2 text-sm font-semibold">
          {t("title")}
          <Disclosure.Indicator />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content className="-mx-2">
        <Disclosure.Body>
          <ol aria-label={t("title")} className={`${panelCard} border border-border`}>
            {(["earn", "spend", "redeem"] as const).map((step) => (
              <li key={step} className="flex flex-col text-sm">
                <span className="font-semibold">{t(step)}</span>
                <span className="text-muted">{t(`${step}Body`)}</span>
              </li>
            ))}
          </ol>
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}
