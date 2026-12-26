"use client";

import { useId, useState } from "react";
import { Button } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Section, TierBadge, TierOutlook, dividedList, heroCard, panelCard } from "@/components/club/parts";
import { QueryState } from "@/components/problem-state";
import { CardsSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { TIER_KEY, useTier } from "@/lib/club";
import type { ClubTier } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatPercent } from "@/lib/format";

type Moment = NonNullable<ClubTier["moment"]>;

export function TierScreen() {
  const t = useTranslations("club.tier");
  const tStates = useTranslations("states");
  const tier = useTier();
  const moment = useMomentOnce(tier.data?.moment ?? null);

  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {tier.data ? (
        <>
          {moment.showing && <MovedUp moment={moment.showing} tier={tier.data} onDone={moment.dismiss} />}
          <MyTier tier={tier.data} />
          <Benefits tier={tier.data} />
          <History tier={tier.data} />
        </>
      ) : (
        <QueryState
          query={tier}
          skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-40", "h-28", "h-28", "h-28"]} />}
        />
      )}
    </>
  );
}

// marked seen only when the Member closes it, so leaving straight away keeps it for next time
function useMomentOnce(fromServer: Moment | null) {
  const queryClient = useQueryClient();
  const [dismissed, setDismissed] = useState(false);
  const { mutate: markSeen } = useMutation({
    mutationFn: () => dataOrThrow(api.POST("/api/club/tier/seen")),
    onSuccess: (tier) => queryClient.setQueryData(TIER_KEY, tier),
  });
  return {
    showing: dismissed ? null : fromServer,
    dismiss: () => {
      setDismissed(true);
      markSeen();
    },
  };
}

function MovedUp({ moment, tier, onDone }: { moment: Moment; tier: ClubTier; onDone: () => void }) {
  const t = useTranslations("club.tier");
  const tTiers = useTranslations("club.tiers");
  const locale = useLocale();
  const id = useId();
  const benefits = tier.tiers.find((rule) => rule.tier === moment.toTier);
  return (
    <section aria-labelledby={id} className={`${heroCard} items-start border-2 border-accent`}>
      <h2 id={id} className="wg-display text-3xl font-bold">
        {t("momentTitle", { tier: tTiers(moment.toTier) })}
      </h2>
      {benefits && (
        <p className="text-sm">
          {t("momentBody", {
            from: tTiers(moment.fromTier),
            to: tTiers(moment.toTier),
            discount: formatPercent(benefits.discountPct, locale),
            multiplier: formatCount(benefits.multiplier, locale),
          })}
        </p>
      )}
      <Button variant="primary" size="sm" onPress={onDone}>
        {t("momentDone")}
      </Button>
    </section>
  );
}

function MyTier({ tier }: { tier: ClubTier }) {
  const t = useTranslations("club.tier");
  const tTiers = useTranslations("club.tiers");
  const locale = useLocale();
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${heroCard} border border-border`}>
      <h2 id={id} className="text-sm font-semibold text-muted">
        {t("current")}
      </h2>
      <p className="wg-display text-4xl font-bold">{tTiers(tier.tier)}</p>
      <p className="text-sm text-muted">{t("qualifying", { points: formatCount(tier.qualifying, locale) })}</p>
      <p className="text-sm text-muted">{t("qualifyingNote")}</p>
      <TierOutlook tier={tier} />
    </section>
  );
}

function Benefits({ tier }: { tier: ClubTier }) {
  const t = useTranslations("club.tier");
  const locale = useLocale();
  return (
    <Section title={t("benefitsTitle")}>
      <div className={`${panelCard} border border-border p-0`}>
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="border-b border-border text-xs text-muted">
              <th scope="col" className="py-2.5 pr-2 pl-4 text-left font-semibold">
                {t("columns.tier")}
              </th>
              <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                {t("columns.from")}
              </th>
              <th scope="col" className="px-2 py-2.5 text-right font-semibold">
                {t("columns.discount")}
              </th>
              <th scope="col" className="py-2.5 pr-4 pl-2 text-right font-semibold">
                {t("columns.rate")}
              </th>
            </tr>
          </thead>
          <tbody>
            {tier.tiers.map((rule) => {
              const mine = rule.tier === tier.tier;
              return (
                <tr
                  key={rule.tier}
                  aria-current={mine ? "true" : undefined}
                  className="border-b border-border last:border-0 aria-[current=true]:bg-surface-secondary aria-[current=true]:font-semibold"
                >
                  <th scope="row" className="py-3 pr-2 pl-4 text-left font-semibold">
                    <span className="flex flex-col items-start gap-1">
                      <TierBadge tier={rule.tier} />
                      {mine && <span className="text-xs">{t("yours")}</span>}
                    </span>
                  </th>
                  <td className="px-2 py-3 text-right">{formatCount(rule.threshold, locale)}</td>
                  <td className="px-2 py-3 text-right">
                    {rule.discountPct > 0 ? formatPercent(rule.discountPct, locale) : t("noDiscount")}
                  </td>
                  <td className="py-3 pr-4 pl-2 text-right">×{formatCount(rule.multiplier, locale)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function History({ tier }: { tier: ClubTier }) {
  const t = useTranslations("club.tier");
  const tTiers = useTranslations("club.tiers");
  const locale = useLocale();
  if (tier.history.length === 0) return null;
  return (
    <Section title={t("historyTitle")}>
      <ul className={dividedList}>
        {tier.history.map((h) => (
          <li key={`${h.at}-${h.toTier}`} className="flex flex-col gap-0.5 px-4 py-3">
            <span className="font-semibold">
              {tTiers(h.fromTier)} → {tTiers(h.toTier)}
            </span>
            <span className="text-xs text-muted">
              {t(`reasons.${h.reason}`)} · {formatMyt(h.at, locale, "date")}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
