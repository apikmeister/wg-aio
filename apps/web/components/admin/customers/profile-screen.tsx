"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Chip, Disclosure } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ADJUSTMENT_CATEGORIES } from "@wg/contract/client";
import { AdjustPanel, BlackInvitePanel } from "@/components/admin/customers/actions";
import { MergedInto } from "@/components/admin/customers/customers-screen";
import { customerKey, fetchProfile } from "@/components/admin/customers/keys";
import type { CustomerProfile } from "@/components/admin/customers/keys";
import { MergePanel } from "@/components/admin/customers/merge";
import { CancelledBox, CancelVoucher } from "@/components/admin/customers/voucher-cancel";
import type { Cancelled } from "@/components/admin/customers/voucher-cancel";
import { BackLink } from "@/components/back-link";
import { Fact, Facts } from "@/components/facts";
import { Panel } from "@/components/jobs/panel";
import { PhoneLinks } from "@/components/phone-links";
import { QueryState } from "@/components/problem-state";
import { CardsSkeleton } from "@/components/states";
import { VehicleLine } from "@/components/vehicle-line";
import { branchName } from "@/lib/board";
import { localName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatRm, formatSignedCount, intlLocale } from "@/lib/format";
import { handOverPhone } from "@/lib/hand-over";
import { formatPhone } from "@/lib/phone";

type Category =
  CustomerProfile["points"]["movements"][number]["category"] | CustomerProfile["points"]["lots"][number]["category"];
const isAdjustment = (c: string): c is (typeof ADJUSTMENT_CATEGORIES)[number] =>
  (ADJUSTMENT_CATEGORIES as readonly string[]).includes(c);

// adjustment categories read the same as on the Adjustment Requests screen
function useCategoryLabel() {
  const t = useTranslations("customers.categories");
  const tAdjustment = useTranslations("adjustments.category");
  return (c: Category) => (isAdjustment(c) ? tAdjustment(c) : t(c));
}

export function CustomerProfileScreen({ id }: { id: string }) {
  const t = useTranslations("customers");
  const tStates = useTranslations("states");
  const tTier = useTranslations("club.tiers");
  const profile = useQuery({ queryKey: customerKey(id), queryFn: () => fetchProfile(id) });
  const p = profile.data;

  return (
    <div className="flex w-full max-w-3xl flex-col gap-5">
      <BackLink href="/customers">{t("back")}</BackLink>
      {!p ? (
        <QueryState
          query={profile}
          skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-24", "h-40", "h-64", "h-40"]} />}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <h1 className="wg-display min-w-0 text-2xl font-bold break-words">{p.name}</h1>
              <Chip size="sm" variant="soft">
                {tTier(p.tier.tier)}
              </Chip>
            </div>
            {/* the phone goes over in memory, never in the address */}
            <Link
              href="/bookings/new"
              onClick={() => handOverPhone(p.phone)}
              className={buttonVariants({ variant: "primary", size: "sm" })}
            >
              {t("newBooking")}
            </Link>
          </div>
          {p.mergedInto && (
            <Panel title={t("mergedTitle")} tone="warning" live={false}>
              <p className="text-sm">
                <MergedInto message="mergedBody" to={p.mergedInto} />
              </p>
            </Panel>
          )}
          <AtAGlance profile={p} />
          <Contact profile={p} />
          {p.bookings.length > 0 && <Bookings profile={p} />}
          {p.garage.length > 0 && <Garage profile={p} />}
          {p.jobs.length > 0 && <Jobs profile={p} />}
          <Points profile={p} />
          <Tier profile={p} />
          {p.vouchers.length > 0 && <Vouchers profile={p} />}
          <NothingYet profile={p} />
          <MoreActions profile={p} />
        </>
      )}
    </div>
  );
}

function AtAGlance({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const locale = useLocale();
  const last = p.jobs.find((j) => j.step !== "cancelled");
  return (
    <Facts>
      <Fact label={t("paid12m")}>{formatRm(p.paid12m.jobsSen, locale)}</Fact>
      {p.paid12m.carsSen !== 0 && <Fact label={t("paidCars12m")}>{formatRm(p.paid12m.carsSen, locale)}</Fact>}
      <Fact label={t("lastVisit")}>
        {!last
          ? t("noVisits")
          : t("visitLine", {
              branch: branchName(last.branch, locale),
              date:
                last.step === "collected" ? formatMyt(last.collectedAt ?? last.start, locale, "date") : t("hereNow"),
            })}
      </Fact>
    </Facts>
  );
}

// the empty sections in one line, rather than a card each
function NothingYet({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const locale = useLocale();
  const empty = [
    p.bookings.length === 0 && t("bookings"),
    p.garage.length === 0 && t("garage"),
    p.jobs.length === 0 && t("jobs"),
    p.vouchers.length === 0 && t("vouchers"),
  ].filter((x): x is string => Boolean(x));
  if (empty.length === 0) return null;
  return (
    <p className="text-sm text-muted">
      {t("nothingYet", { sections: new Intl.ListFormat(intlLocale(locale)).format(empty) })}
    </p>
  );
}

// the rarer actions, out of the way until asked for
function MoreActions({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  if (!p.can.adjust && !p.can.inviteBlack && !p.can.merge) return null;
  return (
    <Disclosure>
      <Disclosure.Heading>
        <Disclosure.Trigger className="flex items-center gap-2 font-semibold">
          {t("moreActions")}
          <Disclosure.Indicator />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="flex flex-col gap-5 pt-3">
          {p.can.adjust && <AdjustPanel profile={p} />}
          {p.can.inviteBlack && <BlackInvitePanel profile={p} />}
          {p.can.merge && <MergePanel profile={p} />}
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}

function Contact({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const tLanguage = useTranslations("language");
  const { status, email, emailVerified } = p.login;
  return (
    <Panel title={t("contact")} live={false}>
      <Facts>
        <Fact label={t("phone")}>
          <span className="tabular-nums">{formatPhone(p.phone)}</span>
        </Fact>
        <Fact label={t("messageLanguage")}>{tLanguage(p.messageLanguage)}</Fact>
        <Fact label={t("login")}>
          <span className="flex flex-col">
            <span>{t(`loginStatus.${status}`)}</span>
            {email && (
              <span className="text-sm font-normal text-muted">
                {t(emailVerified ? "emailVerified" : "emailUnverified", { email })}
              </span>
            )}
          </span>
        </Fact>
      </Facts>
      <div className="flex flex-wrap gap-2">
        <PhoneLinks phone={p.phone} numberShown />
      </div>
    </Panel>
  );
}

function Garage({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  return (
    <Panel title={t("garage")} live={false}>
      {p.garage.length === 0 ? (
        <p className="text-sm text-muted">{t("noVehicles")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {p.garage.map((v) => (
            <li key={v.id}>
              <VehicleLine vehicle={v} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Bookings({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const tStatus = useTranslations("bookingDetail.status");
  const locale = useLocale();
  return (
    <Panel title={t("bookings")} live={false}>
      {p.bookings.length === 0 ? (
        <p className="text-sm text-muted">{t("noBookings")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-separator">
          {p.bookings.map((b) => (
            <VisitRow
              key={b.id}
              visit={b}
              href={`/bookings/${b.id}`}
              title={t("bookingCode", { code: b.code })}
              status={tStatus(b.status)}
              when={formatMyt(b.start, locale)}
            />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Jobs({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  return (
    <Panel title={t("jobs")} live={false}>
      {p.jobs.length === 0 ? (
        <p className="text-sm text-muted">{t("noJobs")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-separator">
          {p.jobs.map((j) => (
            <VisitRow
              key={j.id}
              visit={j}
              href={`/jobs/${j.id}`}
              title={t("jobCode", { code: j.code })}
              status={tStep(j.step)}
              when={formatMyt(j.start, locale, "date")}
              work={
                <>
                  <span className="min-w-0 break-words">{j.services.map((s) => localName(s, locale)).join(", ")}</span>
                  <JobTotal job={j} />
                </>
              }
            />
          ))}
        </ul>
      )}
    </Panel>
  );
}

// what was paid once it's over, the price of the work until then
function JobTotal({ job: j }: { job: CustomerProfile["jobs"][number] }) {
  const t = useTranslations("customers");
  const locale = useLocale();
  const over = j.step === "collected" || j.step === "cancelled";
  const sen = over ? j.paidSen : j.workSen;
  if (sen === 0 && j.step !== "collected") return null;
  return (
    <span className="shrink-0 font-semibold tabular-nums">
      {over ? t("jobPaid", { amount: formatRm(sen, locale) }) : formatRm(sen, locale)}
    </span>
  );
}

// a Booking or Job line, plain text when its Branch is one the actor can't act on
function VisitRow({
  visit,
  href,
  title,
  status,
  when,
  work,
}: {
  visit: CustomerProfile["jobs"][number] | CustomerProfile["bookings"][number];
  href: string;
  title: string;
  status: string;
  when: string;
  work?: ReactNode;
}) {
  const t = useTranslations("customers");
  const locale = useLocale();
  return (
    <li className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        {visit.readOnly ? (
          <span className="font-semibold">{title}</span>
        ) : (
          <Link
            href={href}
            className="inline-flex items-center font-semibold underline-offset-4 hover:underline pointer-coarse:min-h-11"
          >
            {title}
          </Link>
        )}
        <Chip size="sm" variant="soft">
          {status}
        </Chip>
        {visit.readOnly && (
          <Chip size="sm" variant="soft" color="default">
            {t("readOnly")}
          </Chip>
        )}
      </div>
      {work && <p className="flex flex-wrap justify-between gap-x-3">{work}</p>}
      <VehicleLine vehicle={visit.vehicle} />
      <p className="text-sm text-muted">{t("visitLine", { branch: branchName(visit.branch, locale), date: when })}</p>
    </li>
  );
}

function Points({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const category = useCategoryLabel();
  const locale = useLocale();
  const count = (n: number) => formatCount(n, locale);
  const { balance, pending, onHold, debt, lots, movements } = p.points;
  return (
    <Panel title={t("points")} live={false}>
      <Facts>
        <Fact label={t("balance")}>{count(balance)}</Fact>
        <Fact label={t("pending")}>{count(pending)}</Fact>
        <Fact label={t("onHold")}>{count(onHold)}</Fact>
        <Fact label={t("debt")}>{count(debt)}</Fact>
      </Facts>
      <SubList title={t("lots")} empty={t("noLots")} folded>
        {lots.map((l) => (
          <li key={l.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-semibold">
                {category(l.category)} · {l.company.name}
              </span>
              <span className="tabular-nums">
                {t("lotLeft", { remaining: count(l.remaining), amount: count(l.amount) })}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Chip size="sm" variant="soft" color={l.status === "available" ? "success" : "default"}>
                {t(`lotStatus.${l.status}`)}
              </Chip>
              <Chip size="sm" variant="soft">
                {t(l.qualifying ? "qualifying" : "notQualifying")}
              </Chip>
            </div>
            <p className="text-sm text-muted">
              {t("lotDates", {
                earned: formatMyt(l.earnedAt, locale, "date"),
                expires: formatMyt(l.expiresAt, locale, "date"),
              })}
            </p>
          </li>
        ))}
      </SubList>
      <SubList title={t("movements")} empty={t("noMovements")} folded>
        {movements.map((m) => (
          <li key={m.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-semibold">
                {category(m.category)} · {m.company.name}
              </span>
              <span className="font-semibold tabular-nums">{formatSignedCount(m.points, locale)}</span>
            </div>
            {m.reason && <p className="text-sm break-words">{m.reason}</p>}
            <p className="text-sm text-muted">
              {[
                formatMyt(m.at, locale),
                t("balanceAfter", { points: count(m.balanceAfter) }),
                m.pendingAfter > 0 && t("pendingAfter", { points: count(m.pendingAfter) }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </li>
        ))}
      </SubList>
    </Panel>
  );
}

function Tier({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const tTier = useTranslations("club.tiers");
  const tReason = useTranslations("club.tier.reasons");
  const locale = useLocale();
  const { tier, qualifying, heldUntil, history } = p.tier;
  return (
    <Panel title={t("tier")} live={false}>
      <p className="wg-display text-xl font-bold">{tTier(tier)}</p>
      <p className="text-sm">{t("qualifyingPoints", { points: formatCount(qualifying, locale) })}</p>
      {heldUntil && <p className="text-sm">{t("heldUntil", { date: formatMyt(heldUntil, locale, "date") })}</p>}
      <SubList title={t("tierHistory")} empty={t("noTierHistory")}>
        {history.map((h) => (
          <li key={`${h.at}-${h.toTier}`} className="py-2 text-sm first:pt-0 last:pb-0">
            {[
              t("tierChange", { from: tTier(h.fromTier), to: tTier(h.toTier) }),
              tReason(h.reason),
              formatMyt(h.at, locale, "date"),
            ].join(" · ")}
          </li>
        ))}
      </SubList>
    </Panel>
  );
}

function Vouchers({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const locale = useLocale();
  const [cancelled, setCancelled] = useState<Cancelled | null>(null);
  return (
    <Panel title={t("vouchers")} live={false}>
      {cancelled && <CancelledBox result={cancelled} />}
      {p.vouchers.length === 0 ? (
        <p className="text-sm text-muted">{t("noVouchers")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-separator">
          {p.vouchers.map((v) => {
            const name = v.name ? localName(v.name, locale) : t("welcomeVoucher");
            return (
              <li key={v.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold break-words">{name}</span>
                  <Chip size="sm" variant="soft" color={v.status === "active" ? "success" : "default"}>
                    {t(`voucherStatus.${v.status}`)}
                  </Chip>
                </div>
                <p className="text-sm text-muted">
                  {t("voucherLine", { company: v.company.name, date: formatMyt(v.expiresAt, locale, "date") })}
                </p>
                {p.can.cancelVoucher && v.status === "active" && (
                  <CancelVoucher
                    customerId={p.id}
                    voucherId={v.id}
                    name={name}
                    approvers={p.approvers}
                    onCancelled={setCancelled}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

// a titled list inside a panel, or a line saying there's nothing; a long one can start folded
function SubList({
  title,
  empty,
  folded = false,
  children,
}: {
  title: string;
  empty: string;
  folded?: boolean;
  children: ReactNode[];
}) {
  const id = useId();
  const list = (
    <ul aria-labelledby={id} className="flex flex-col divide-y divide-separator">
      {children}
    </ul>
  );
  if (folded && children.length > 0) {
    return (
      <Disclosure className="border-t border-separator pt-3">
        <Disclosure.Heading>
          <Disclosure.Trigger className="flex items-center gap-2 font-semibold pointer-coarse:min-h-11">
            <span id={id}>{title}</span>
            <Disclosure.Indicator />
          </Disclosure.Trigger>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body className="pt-2">{list}</Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
    );
  }
  return (
    <div className="flex flex-col gap-2 border-t border-separator pt-3">
      <h3 id={id} className="font-semibold">
        {title}
      </h3>
      {children.length === 0 ? <p className="text-sm text-muted">{empty}</p> : list}
    </div>
  );
}
