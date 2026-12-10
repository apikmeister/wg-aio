"use client";

import { useId } from "react";
import Link from "next/link";
import { Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { GarageList } from "@/components/club/garage";
import { Bell } from "@/components/club/notifications";
import { Section, TierProgress, heroCard } from "@/components/club/parts";
import { ProblemState } from "@/components/problem-state";
import { SignOutButton } from "@/components/sign-out-button";
import { CheckInQr } from "@/components/club/check-in-qr";
import { PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { TIER_KEY, localName, vehicleName } from "@/lib/club";
import type { ClubHome, NextVisit } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount } from "@/lib/format";

export function MemberHome() {
  const t = useTranslations("club.home");
  const tStates = useTranslations("states");
  const home = useQuery({ queryKey: ["club", "home"], queryFn: () => dataOrThrow(api.GET("/api/club/home")) });

  if (home.isPending) return <PageSkeleton label={tStates("loading")} rows={3} />;
  if (home.isError) return <ProblemState error={home.error} onRetry={() => void home.refetch()} />;

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h1 className="wg-display min-w-0 text-2xl font-bold">{t("welcome")}</h1>
        <div className="flex shrink-0 items-center gap-1">
          <Bell />
          <Link
            href="/profile"
            aria-label={t("profile")}
            className={buttonVariants({ variant: "ghost", size: "sm", isIconOnly: true })}
          >
            <PersonIcon />
          </Link>
        </div>
      </div>
      <TierMoment />
      <PointsCard home={home.data} />
      <NextVisitCard visit={home.data.nextVisit} />
      <Section title={t("garage")}>
        <GarageList vehicles={home.data.vehicles} />
      </Section>
      <ReferralCard />
      <div className="self-start">
        <SignOutButton site="club" />
      </div>
    </>
  );
}

function ReferralCard() {
  const t = useTranslations("club.home");
  return (
    <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-border bg-surface p-4">
      <p className="font-semibold">{t("referralTitle")}</p>
      <p className="text-sm text-muted">{t("referralBody")}</p>
      <Link href="/referral" className={buttonVariants({ variant: "secondary", size: "sm" })}>
        {t("referralLink")}
      </Link>
    </div>
  );
}

function PersonIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  );
}

// a move up not yet seen; it stays until the Member closes it on the Tier page
function TierMoment() {
  const t = useTranslations("club");
  const id = useId();
  const tier = useQuery({ queryKey: TIER_KEY, queryFn: () => dataOrThrow(api.GET("/api/club/tier")) });
  const moment = tier.data?.moment;
  if (!moment) return null;
  return (
    <section aria-labelledby={id} className={`${heroCard} border-2 border-accent`}>
      <h2 id={id} className="wg-display text-2xl font-bold">
        {t("tier.momentTitle", { tier: t(`tiers.${moment.toTier}`) })}
      </h2>
      <p className="text-sm">
        {t("home.momentBody", { from: t(`tiers.${moment.fromTier}`), to: t(`tiers.${moment.toTier}`) })}
      </p>
      <Link href="/tier" className={`${buttonVariants({ variant: "primary", size: "sm" })} self-start`}>
        {t("home.momentLink")}
      </Link>
    </section>
  );
}

function PointsCard({ home }: { home: ClubHome }) {
  const t = useTranslations("club.home");
  const tTiers = useTranslations("club.tiers");
  const locale = useLocale();
  const id = useId();
  const { points } = home;
  const next = points.nextTier;

  return (
    <section aria-labelledby={id} className={`${heroCard} border border-border`}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={id} className="text-sm font-semibold text-muted">
          {t("points")}
        </h2>
        <Link href="/tier" className="shrink-0">
          <Chip size="sm" color="accent">
            {tTiers(home.tier)}
          </Chip>
          <span className="sr-only">, {t("seeTier")}</span>
        </Link>
      </div>
      <Link
        href="/points"
        className="wg-display self-start text-4xl font-bold tabular-nums underline-offset-4 hover:underline"
      >
        {formatCount(points.spendable, locale)}
        <span className="sr-only"> {t("seePoints")}</span>
      </Link>
      {points.pending > 0 && (
        <p className="text-sm text-muted">
          {points.soonestAvailable
            ? t("pendingUntil", {
                points: formatCount(points.pending, locale),
                date: formatMyt(points.soonestAvailable.availableAt, locale, "date"),
              })
            : t("pending", { points: formatCount(points.pending, locale) })}
        </p>
      )}
      {points.soonestExpiry && (
        <Link
          href="/rewards"
          className="self-start text-sm font-semibold underline decoration-warning underline-offset-4"
        >
          {t("expiring", {
            points: formatCount(points.soonestExpiry.points, locale),
            date: formatMyt(points.soonestExpiry.expiresAt, locale, "date"),
          })}
        </Link>
      )}
      {next ? (
        <TierProgress value={points.qualifying} max={next.qualifying} tier={next.tier}>
          {t("qualifying", {
            have: formatCount(points.qualifying, locale),
            need: formatCount(next.qualifying, locale),
            tier: tTiers(next.tier),
          })}
        </TierProgress>
      ) : (
        <p className="text-xs text-muted">{t("topTier")}</p>
      )}
      <Link href="/rewards" className={`${buttonVariants({ variant: "primary", size: "sm" })} self-start`}>
        {t("getRewards")}
      </Link>
    </section>
  );
}

function NextVisitCard({ visit }: { visit: NextVisit | null }) {
  const t = useTranslations("club.home");
  const locale = useLocale();
  const book = buttonVariants({ variant: "primary", size: "sm" });

  return (
    <Section title={t("nextVisit")}>
      {visit ? (
        <div className="flex items-start justify-between gap-4 rounded-[var(--radius)] border border-border bg-surface p-4">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="wg-display font-semibold">{formatMyt(visit.start, locale)}</p>
            <p className="text-sm text-muted">{localName(visit.branch.name, locale)}</p>
            <p className="text-sm break-words">
              {vehicleName(visit.vehicle)}
              {visit.vehicle.plate && <span className="wg-display font-semibold"> · {visit.vehicle.plate}</span>}
            </p>
            <p className="font-mono text-xs text-muted">{visit.code}</p>
            <Link
              href={`/bookings/${visit.id}`}
              className={`${buttonVariants({ variant: "secondary", size: "sm" })} mt-1 self-start`}
            >
              {t("viewBooking")}
            </Link>
          </div>
          <CheckInQr bookingId={visit.id} code={visit.code} />
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3 rounded-[var(--radius)] border border-dashed border-border bg-surface p-4">
          <p className="font-semibold">{t("noBooking")}</p>
          <p className="text-sm text-muted">{t("noBookingBody")}</p>
          <Link href="/book" className={book}>
            {t("bookVisit")}
          </Link>
        </div>
      )}
    </Section>
  );
}
