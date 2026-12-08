"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button, Chip, ProgressBar } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Section } from "@/components/club/parts";
import { ProblemState } from "@/components/problem-state";
import { CardsSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import type { ClubTier } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatPercent } from "@/lib/format";

type Moment = NonNullable<ClubTier["moment"]>;

export function TierScreen() {
  const t = useTranslations("club.tier");
  const tStates = useTranslations("states");
  const tier = useQuery({ queryKey: ["club", "tier"], queryFn: () => dataOrThrow(api.GET("/api/club/tier")) });
  const moment = useMomentOnce(tier.data?.moment ?? null);

  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {tier.isPending ? (
        <CardsSkeleton label={tStates("loading")} heights={["h-40", "h-28", "h-28", "h-28"]} />
      ) : tier.isError ? (
        <ProblemState error={tier.error} onRetry={() => void tier.refetch()} />
      ) : (
        <>
          {moment.showing && <MovedUp moment={moment.showing} tier={tier.data} onDone={moment.dismiss} />}
          <MyTier tier={tier.data} />
          <Benefits tier={tier.data} />
          <History tier={tier.data} />
        </>
      )}
    </>
  );
}

// the server forgets the moment as soon as it's shown; this page keeps it until the Member closes it
function useMomentOnce(fromServer: Moment | null) {
  const [kept, setKept] = useState<Moment | null>(null);
  const [dismissed, setDismissed] = useState(false);
  if (fromServer && !kept) setKept(fromServer);

  const { mutate: markSeen } = useMutation({ mutationFn: () => dataOrThrow(api.POST("/api/club/tier/seen")) });
  const sent = useRef(false);
  useEffect(() => {
    if (!kept || sent.current) return;
    sent.current = true;
    markSeen();
  }, [kept, markSeen]);

  return { showing: dismissed ? null : kept, dismiss: () => setDismissed(true) };
}

function MovedUp({ moment, tier, onDone }: { moment: Moment; tier: ClubTier; onDone: () => void }) {
  const t = useTranslations("club.tier");
  const tTiers = useTranslations("club.tiers");
  const locale = useLocale();
  const id = useId();
  const benefits = tier.tiers.find((b) => b.tier === moment.toTier);
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col items-start gap-3 rounded-[var(--radius)] border-2 border-accent bg-surface p-5 text-surface-foreground"
    >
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
  const next = tier.next;
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-5 text-surface-foreground"
    >
      <h2 id={id} className="text-sm font-semibold text-muted">
        {t("current")}
      </h2>
      <p className="wg-display text-4xl font-bold">{tTiers(tier.tier)}</p>
      <p className="text-sm text-muted">{t("qualifying", { points: formatCount(tier.qualifying, locale) })}</p>
      {tier.heldUntil && (
        <p className="text-sm text-muted">{t("heldUntil", { date: formatMyt(tier.heldUntil, locale, "date") })}</p>
      )}
      {next ? (
        <ProgressBar
          aria-label={t("progressTo", { tier: tTiers(next.tier) })}
          value={tier.qualifying}
          minValue={0}
          maxValue={next.threshold}
          color="accent"
          size="sm"
          className="gap-1.5"
        >
          <ProgressBar.Track>
            <ProgressBar.Fill />
          </ProgressBar.Track>
          <span className="text-xs text-muted">
            {t("needed", { points: formatCount(next.needed, locale), tier: tTiers(next.tier) })}
          </span>
        </ProgressBar>
      ) : (
        <p className="text-sm text-muted">{t("topTier")}</p>
      )}
    </section>
  );
}

function Benefits({ tier }: { tier: ClubTier }) {
  const t = useTranslations("club.tier");
  const tTiers = useTranslations("club.tiers");
  const locale = useLocale();
  return (
    <Section title={t("benefitsTitle")}>
      <ul className="flex flex-col gap-2">
        {tier.tiers.map((b) => {
          const mine = b.tier === tier.tier;
          return (
            <li
              key={b.tier}
              aria-current={mine ? "true" : undefined}
              className="flex flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4 aria-[current=true]:border-accent"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="wg-display text-lg font-bold">{tTiers(b.tier)}</span>
                {mine && (
                  <Chip size="sm" color="accent">
                    {t("yours")}
                  </Chip>
                )}
              </div>
              <span className="text-sm text-muted">{t("from", { points: formatCount(b.threshold, locale) })}</span>
              <span className="text-sm">
                {b.discountPct > 0
                  ? t("discount", { discount: formatPercent(b.discountPct, locale) })
                  : t("noDiscount")}
              </span>
              <span className="text-sm">{t("multiplier", { multiplier: formatCount(b.multiplier, locale) })}</span>
            </li>
          );
        })}
      </ul>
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
      <ul className="flex flex-col divide-y divide-separator rounded-[var(--radius)] border border-border bg-surface">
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
