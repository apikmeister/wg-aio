"use client";

import { useId } from "react";
import Link from "next/link";
import { Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { GarageList } from "@/components/club/garage";
import {
  BookCareLink,
  ExpiryLine,
  HeldLines,
  Section,
  TierProgress,
  heroCard,
  panelCard,
} from "@/components/club/parts";
import { ProblemState } from "@/components/problem-state";
import { CheckInQr } from "@/components/club/check-in-qr";
import { PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { HOME_KEY, NOTIFICATIONS_KEY, TIER_KEY, isOwned, localName, useClubHome, vehicleName } from "@/lib/club";
import type { ClubHome, NextVisit, OwnedVehicle } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatDate } from "@/lib/format";

export function MemberHome() {
  const t = useTranslations("club.home");
  const tStates = useTranslations("states");
  const home = useClubHome();

  if (home.isPending) return <PageSkeleton label={tStates("loading")} rows={3} />;
  if (home.isError) return <ProblemState error={home.error} onRetry={() => void home.refetch()} />;

  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t(home.data.claim ? "welcomeNew" : "welcome")}</h1>
      {home.data.claim && <ClaimMoment claim={home.data.claim} />}
      <TierMoment />
      <PointsCard home={home.data} />
      {home.data.vehicles
        .filter(isOwned)
        .filter((v) => v.careReminder?.overdue)
        .map((v) => (
          <CareDue key={v.id} vehicle={v} />
        ))}
      <NextVisitCard visit={home.data.nextVisit} />
      <Section title={t("garage")}>
        <GarageList vehicles={home.data.vehicles} />
      </Section>
      <ReferralCard />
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

// Points waiting from before the first sign-in; reading its notification puts it away
function ClaimMoment({ claim }: { claim: NonNullable<ClubHome["claim"]> }) {
  const t = useTranslations("club.home");
  const locale = useLocale();
  const id = useId();
  const queryClient = useQueryClient();
  const read = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/club/notifications/{id}/read", { params: { path: { id: claim.notificationId } } })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
      void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
    },
  });
  return (
    <section aria-labelledby={id} className={`${heroCard} border-2 border-accent`}>
      <h2 id={id} className="wg-display text-2xl font-bold">
        {t("claimTitle", { points: formatCount(claim.points, locale) })}
      </h2>
      <p className="text-sm">{t("claimBody")}</p>
      <Link
        href="/rewards"
        onClick={() => read.mutate()}
        className={`${buttonVariants({ variant: "primary", size: "sm" })} self-start`}
      >
        {t("claimLink")}
      </Link>
    </section>
  );
}

// the server decides what's overdue, against the Demo Clock
function CareDue({ vehicle }: { vehicle: OwnedVehicle }) {
  const t = useTranslations("club");
  const locale = useLocale();
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${panelCard} items-start border border-warning/50`}>
      <h2 id={id} className="wg-display font-semibold break-words">
        {t("home.careDue", { car: vehicleName(vehicle) })}
      </h2>
      {vehicle.careReminder && (
        <p className="text-sm text-muted">
          {t("vehicle.overdueSince", { date: formatDate(vehicle.careReminder.dueOn, locale) })}
        </p>
      )}
      <BookCareLink vehicleId={vehicle.id} />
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
      <HeldLines held={points.held} />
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
      {points.soonestExpiry && <ExpiryLine expiry={points.soonestExpiry} href="/rewards" />}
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
