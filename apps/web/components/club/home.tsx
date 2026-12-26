"use client";

import { useId } from "react";
import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { GarageList } from "@/components/club/garage";
import {
  BookCareLink,
  ExpiryText,
  HeldLines,
  Section,
  TierBadge,
  coverLink,
  dividedList,
  heroCard,
  panelCard,
} from "@/components/club/parts";
import { formatReady } from "@/components/bookings/drop-off";
import { ProblemState } from "@/components/problem-state";
import { CheckInQr } from "@/components/club/check-in-qr";
import { PageSkeleton } from "@/components/states";
import { againHref, isOwned, localName, useClubHome, useReadNotification, useTier, vehicleName } from "@/lib/club";
import type { ClubHome, HomeJob, OwnedVehicle, UpcomingVisit } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatDate, formatPercent, formatRm, intlLocale } from "@/lib/format";
import { STEPS } from "@/lib/job-steps";

export function MemberHome() {
  const t = useTranslations("club.home");
  const tStates = useTranslations("states");
  const home = useClubHome();

  if (home.isPending) return <PageSkeleton label={tStates("loading")} rows={3} />;
  if (home.isError && !home.data) return <ProblemState error={home.error} onRetry={() => void home.refetch()} />;

  return (
    <>
      <h1 className="wg-display text-2xl font-bold break-words">
        {t(home.data.claim ? "welcomeNew" : "welcome", { name: home.data.name })}
      </h1>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-x-6">
        <div className="flex min-w-0 flex-col gap-5">
          {home.data.jobs.length > 0 && <CarsWithUs jobs={home.data.jobs} />}
          {home.data.claim && <ClaimMoment claim={home.data.claim} />}
          <TierMoment />
          {home.data.vehicles
            .filter(isOwned)
            .filter((v) => v.careReminder?.overdue)
            .map((v) => (
              <CareDue key={v.id} vehicle={v} />
            ))}
          {(home.data.visits.length > 0 || home.data.jobs.length === 0) && (
            <Visits visits={home.data.visits} last={home.data.lastVisit} />
          )}
        </div>
        <PointsRow home={home.data} />
        <Section title={t("garage")}>
          <GarageList vehicles={home.data.vehicles} />
        </Section>
        <ReferralCard />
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

// a move up not yet seen; it stays until the Member closes it on the Tier page
function TierMoment() {
  const t = useTranslations("club");
  const id = useId();
  const moment = useTier().data?.moment;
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
  const read = useReadNotification();
  return (
    <section aria-labelledby={id} className={`${heroCard} border-2 border-accent`}>
      <h2 id={id} className="wg-display text-2xl font-bold">
        {t("claimTitle", { points: formatCount(claim.points, locale) })}
      </h2>
      <p className="text-sm">{t("claimBody")}</p>
      <Link
        href="/rewards"
        onClick={() => read.mutate(claim.notificationId)}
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

// a line, not a hero: the next visit comes first on Home, and the whole row opens Rewards
function PointsRow({ home }: { home: ClubHome }) {
  const t = useTranslations("club.home");
  const tTier = useTranslations("club.tier");
  const locale = useLocale();
  const id = useId();
  const rule = useTier().data?.tiers.find((r) => r.tier === home.tier);
  const { points } = home;

  return (
    <section aria-labelledby={id} className={`${panelCard} relative border border-border`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <h2 id={id} className="text-sm font-semibold text-muted">
            {t("points")}
          </h2>
          <Link href="/rewards" className={`wg-display self-start text-3xl font-bold tabular-nums ${coverLink}`}>
            {formatCount(points.spendable, locale)}
            <span className="sr-only"> {t("seeRewards")}</span>
          </Link>
          <p className="text-sm text-muted">{t("readyToSpend")}</p>
        </div>
        <div className="flex flex-col items-end gap-1 text-right">
          <TierBadge tier={home.tier} />
          {rule && rule.discountPct > 0 && (
            <span className="text-xs text-muted">
              {tTier("discount", { discount: formatPercent(rule.discountPct, locale) })}
            </span>
          )}
        </div>
      </div>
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
      {points.soonestExpiry && (
        <p className="text-sm font-semibold">
          <ExpiryText expiry={points.soonestExpiry} />
        </p>
      )}
    </section>
  );
}

function CarsWithUs({ jobs }: { jobs: HomeJob[] }) {
  const t = useTranslations("club.home");
  return (
    <Section title={t("withUs")}>
      <ul className="flex flex-col gap-3">
        {jobs.map((job) => (
          <JobCard key={job.id} job={job} />
        ))}
      </ul>
    </Section>
  );
}

function JobCard({ job }: { job: HomeJob }) {
  const t = useTranslations("club.home");
  const tJob = useTranslations("memberJob");
  const locale = useLocale();
  const id = useId();
  const due = job.amountDueSen ?? 0;
  const ready = job.step === "ready";
  const status = job.awaitingCustomer ? tJob("needsYou") : ready ? t("readyToCollect") : tJob(`step.${job.step}`);
  const detail = job.awaitingCustomer
    ? tJob("needsYouBody")
    : ready
      ? due > 0
        ? t("leftToPay", { amount: formatRm(due, locale) })
        : t("allPaid")
      : tJob("readyAround", { time: formatReady(job.start, job.readyAround, locale) });
  const action = job.awaitingCustomer
    ? { href: `/jobs/${job.id}/agreed-work`, label: tJob("review") }
    : ready && due > 0
      ? { href: `/jobs/${job.id}`, label: t("payBill") }
      : null;
  const reached = STEPS.indexOf(job.step as (typeof STEPS)[number]);

  return (
    <li aria-labelledby={id} className={`${panelCard} gap-4 border border-border p-5`}>
      <div className="flex flex-col gap-1">
        <p className="text-sm break-words text-muted">
          {vehicleName(job.vehicle)}
          {job.vehicle.plate && (
            <span className="wg-display font-semibold whitespace-nowrap text-foreground"> · {job.vehicle.plate}</span>
          )}
        </p>
        <p id={id} className="wg-display text-2xl font-bold text-pretty">
          {status}
        </p>
        <p className="text-sm text-pretty">{detail}</p>
        <p className="text-sm text-muted">{localName(job.branch.name, locale)}</p>
      </div>
      <div aria-hidden className="flex gap-1.5">
        {STEPS.slice(0, -1).map((step, i) => (
          <span key={step} className={`h-1.5 flex-1 rounded-full ${i <= reached ? "bg-foreground" : "bg-border"}`} />
        ))}
      </div>
      <Link
        href={action?.href ?? `/jobs/${job.id}`}
        className={`${buttonVariants({ variant: action ? "primary" : "secondary" })} min-h-11 self-start`}
      >
        {action?.label ?? tJob("follow")}
      </Link>
    </li>
  );
}

function Visits({ visits: [next, ...later], last }: { visits: UpcomingVisit[]; last: ClubHome["lastVisit"] }) {
  const t = useTranslations("club.home");
  const locale = useLocale();
  if (!next) {
    return (
      <Section title={t("nextVisit")}>
        <div className="flex flex-col items-start gap-3 rounded-[var(--radius)] border border-dashed border-border bg-surface p-4">
          <p className="font-semibold">{t("noBooking")}</p>
          <p className="text-sm text-muted">
            {last && last.services.length > 0
              ? t("lastVisit", {
                  car: vehicleName(last.vehicle),
                  services: new Intl.ListFormat(intlLocale(locale)).format(
                    last.services.map((s) => localName(s, locale)),
                  ),
                })
              : t("noBookingBody")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href="/book" className={buttonVariants({ variant: "primary", size: "sm" })}>
              {t("bookVisit")}
            </Link>
            {last && last.services.length > 0 && (
              <Link
                href={againHref({ ...last, vehicle: last.vehicle.id, branch: last.branch.id })}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                {t(last.quotedCode ? "askAgain" : "sameAgain")}
              </Link>
            )}
          </div>
        </div>
      </Section>
    );
  }
  return (
    <>
      <Section title={t("nextVisit")}>
        <NextVisitCard visit={next} />
      </Section>
      {later.length > 0 && (
        <Section title={t("laterVisits")}>
          <ul className={dividedList}>
            {later.map((v) => (
              <LaterVisit key={v.id} visit={v} />
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

function LaterVisit({ visit }: { visit: UpcomingVisit }) {
  const locale = useLocale();
  return (
    <li className="relative flex flex-col gap-1 p-4">
      <Link href={`/bookings/${visit.id}`} className={`wg-display self-start font-semibold ${coverLink}`}>
        {formatMyt(visit.start, locale)}
      </Link>
      <p className="text-sm break-words">
        {vehicleName(visit.vehicle)}
        {visit.vehicle.plate && (
          <span className="wg-display font-semibold whitespace-nowrap"> · {visit.vehicle.plate}</span>
        )}
      </p>
      <p className="text-sm text-muted">{localName(visit.branch.name, locale)}</p>
    </li>
  );
}

function NextVisitCard({ visit }: { visit: UpcomingVisit }) {
  const t = useTranslations("club.home");
  const locale = useLocale();
  return (
    <div className="flex items-start justify-between gap-4 rounded-[var(--radius)] border border-border bg-surface p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="wg-display font-semibold">{formatMyt(visit.start, locale)}</p>
        <p className="text-sm text-muted">{localName(visit.branch.name, locale)}</p>
        <p className="text-sm break-words">
          {vehicleName(visit.vehicle)}
          {visit.vehicle.plate && (
            <span className="wg-display font-semibold whitespace-nowrap"> · {visit.vehicle.plate}</span>
          )}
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
  );
}
