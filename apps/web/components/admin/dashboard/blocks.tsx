"use client";

import Link from "next/link";
import { Card, Chip } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { FiguresTable } from "@/components/admin/reports/parts";
import { PointsLane } from "@/components/points-lane";
import type { Mark } from "@/components/wordmark";
import { formatCount, formatDay, formatMonth, formatPercent, formatRm, formatRmOrDash } from "@/lib/format";
import { Block, MutedText, Panel, Stat, StatList } from "./parts";
import type { ViewProps } from "./types";

const TIERS = ["silver", "gold", "platinum", "black"] as const;

export function NoShows({ view }: ViewProps) {
  const t = useTranslations("dashboard.noShows");
  const tWhole = useTranslations("dashboard");
  const locale = useLocale();
  const { from, to, branches } = view.data.noShows;
  const rows = view.pickBranches(branches);
  return (
    <Block
      title={t("title")}
      href="/reports#report-noShows"
      note={`${formatDay(from, locale)} – ${formatDay(to, locale)}`}
    >
      {rows.every((b) => b.noShows === 0 && b.depositsKeptSen === 0 && b.depositsRefundedSen === 0) ? (
        <MutedText>{t("empty")}</MutedText>
      ) : (
        <div className="rounded-[var(--radius)] bg-surface p-4">
          <FiguresTable
            label={t("title")}
            head={[tWhole("branch"), t("count"), t("kept"), t("refunded")]}
            rows={rows.map((b) => ({
              key: b.branchId,
              cells: [
                view.branchName(b.branchId),
                formatCount(b.noShows, locale),
                formatRmOrDash(b.depositsKeptSen, locale),
                formatRmOrDash(b.depositsRefundedSen, locale),
              ],
            }))}
          />
        </div>
      )}
    </Block>
  );
}

export function BaysAndJobs({ view }: ViewProps) {
  const t = useTranslations("dashboard.bays");
  const tWhole = useTranslations("dashboard");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  const { month, lastMonth, branches } = view.data.baysAndJobs;
  const rows = view.pickBranches(branches);
  return (
    <Block title={t("title")} href="/jobs" note={formatMonth(month, locale)}>
      {rows.length === 0 ? (
        <MutedText>{t("empty")}</MutedText>
      ) : (
        <div className="rounded-[var(--radius)] bg-surface p-4">
          <FiguresTable
            label={t("title")}
            head={[tWhole("branch"), t("bayUse"), t("collected"), t("open")]}
            rows={rows.map((b) => ({
              key: b.branchId,
              cells: [
                view.branchName(b.branchId),
                <Under
                  key="use"
                  note={
                    b.lastMonthBayUsePercent !== null &&
                    t("lastMonth", {
                      percent: formatPercent(b.lastMonthBayUsePercent, locale),
                      month: formatMonth(lastMonth, locale),
                    })
                  }
                >
                  {formatPercent(b.bayUsePercent, locale)}
                </Under>,
                formatCount(b.jobsCollected, locale),
                b.open.length === 0
                  ? "—"
                  : b.open.map((o) => (
                      <span key={o.step} className="block">
                        {t("openAt", { step: tStep(o.step), count: o.jobs })}
                      </span>
                    )),
              ],
            }))}
          />
        </div>
      )}
    </Block>
  );
}

const Under = ({ note, children }: { note: string | false; children: string }) => (
  <>
    {children}
    {note && <span className="block text-xs font-normal text-muted">{note}</span>}
  </>
);

const markOf = (code: string): Mark => (code === "wg_automotives" ? "wheelersgate" : "detailing");

// the one thing only WG has: Points that bring a Customer from one Company to the other
export function CrossCompany({ view }: ViewProps) {
  const t = useTranslations("dashboard.crossCompany");
  const tWhole = useTranslations("dashboard");
  const locale = useLocale();
  const { customers, flows } = view.data.crossCompany;
  const company = (code: string) => view.data.pointsOwed.companies.find((c) => c.code === code)?.name ?? code;
  return (
    <Block
      title={t("title")}
      href="/reports?range=last12Months#report-flows"
      note={[t("sinceStart"), view.isAllBranches ? null : tWhole("wholeBusiness")].filter(Boolean).join(" · ")}
    >
      {customers === 0 ? (
        <MutedText>{t("empty")}</MutedText>
      ) : (
        <Card className="min-w-0 gap-0 p-4">
          <p className="flex flex-wrap items-baseline gap-x-3">
            <span className="wg-display text-2xl font-semibold tabular-nums sm:text-3xl">
              {formatCount(customers, locale)}
            </span>
            <span className="text-sm text-pretty text-muted">{t("customers", { count: customers })}</span>
          </p>
          <ul aria-label={t("title")} className="flex flex-col divide-y divide-separator [&>li:last-child]:pb-0">
            {flows.map((f) => (
              <PointsLane
                key={`${f.from}-${f.to}`}
                from={{ mark: markOf(f.from), title: company(f.from), body: t("earned") }}
                points={t("points", { count: f.points })}
                to={{
                  mark: markOf(f.to),
                  title: company(f.to),
                  body: f.points === 0 ? t("nothingSpent") : t("spent", { amount: formatRm(f.sen, locale) }),
                }}
              />
            ))}
          </ul>
        </Card>
      )}
    </Block>
  );
}

export function PointsOwed({ view }: ViewProps) {
  const t = useTranslations("dashboard.points");
  const tWhole = useTranslations("dashboard");
  const locale = useLocale();
  const { companies, totals } = view.data.pointsOwed;
  return (
    <Block
      title={t("title")}
      href="/reports#report-liability"
      note={[t("now"), view.isAllBranches ? null : tWhole("wholeBusiness")].filter(Boolean).join(" · ")}
    >
      {companies.length === 0 ? (
        <MutedText>{t("empty")}</MutedText>
      ) : (
        <Card className="min-w-0 gap-4 p-4">
          <dl className="flex flex-col">
            <dt className="text-sm text-muted">{t("owed")}</dt>
            <dd className="wg-display text-2xl font-semibold whitespace-nowrap tabular-nums sm:text-3xl">
              {formatRm(totals.sen, locale)}
            </dd>
            <dd className="text-sm text-muted tabular-nums">{t("pointsCount", { count: totals.points })}</dd>
          </dl>
          <ul aria-label={t("byCompany")} className="flex flex-col divide-y divide-separator text-sm">
            {companies.map((c) => (
              <li key={c.companyId} className="flex items-center justify-between gap-3 py-2">
                <span className="flex min-w-0 flex-col">
                  <span>{c.name}</span>
                  <span className="text-xs text-muted tabular-nums">{t("pointsCount", { count: c.points })}</span>
                </span>
                <span className="shrink-0 tabular-nums">{formatRm(c.sen, locale)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Block>
  );
}

export function Customers({ view }: ViewProps) {
  const t = useTranslations("dashboard.customers");
  const tTier = useTranslations("dashboard.tiers");
  const tWhole = useTranslations("dashboard");
  const locale = useLocale();
  const c = view.data.customers;
  return (
    <Block
      title={t("title")}
      href="/customers"
      note={[formatMonth(c.month, locale), view.isAllBranches ? null : tWhole("wholeBusiness")]
        .filter(Boolean)
        .join(" · ")}
    >
      <div className="flex flex-col gap-4 rounded-[var(--radius)] bg-surface p-4">
        <StatList>
          <Stat label={t("new")} value={formatCount(c.new, locale)} />
          <Stat label={t("returning")} value={formatCount(c.returning, locale)} />
        </StatList>
        <ul aria-label={t("perTier")} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {TIERS.map((tier) => (
            <li key={tier} className="flex flex-col rounded-[calc(var(--radius)*0.75)] bg-surface-secondary px-3 py-2">
              <span className="text-xs text-muted">{tTier(tier)}</span>
              <span className="wg-display text-lg font-semibold tabular-nums">
                {formatCount(c.perTier[tier], locale)}
              </span>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-1.5">
          <h3 className="text-sm font-semibold">{t("top")}</h3>
          {c.top.length === 0 ? (
            <MutedText>{t("noTop")}</MutedText>
          ) : (
            <ol aria-label={t("top")} className="flex flex-col divide-y divide-separator text-sm">
              {c.top.map((p) => (
                <li
                  key={p.customerId}
                  className="relative flex items-center justify-between gap-3 rounded-sm py-1.5 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-focus pointer-coarse:min-h-11"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Link
                      href={`/customers/${p.customerId}`}
                      className="truncate underline decoration-muted/50 underline-offset-4 outline-none after:absolute after:inset-0 hover:decoration-current"
                    >
                      {p.name}
                    </Link>
                    <Chip size="sm" variant="soft">
                      {tTier(p.tier)}
                    </Chip>
                  </span>
                  <span className="shrink-0 tabular-nums">{formatRm(p.paidSen, locale)}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </Block>
  );
}

export function Showroom({ view }: ViewProps) {
  const t = useTranslations("dashboard.showroom");
  const tWhole = useTranslations("dashboard");
  const locale = useLocale();
  const s = view.data.showroom;
  const sold = s.months.filter((m) => m.sales > 0);
  return (
    <Block title={t("title")} href="/showroom/listings" note={view.isAllBranches ? undefined : tWhole("wholeBusiness")}>
      <div className="grid gap-x-8 gap-y-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <Panel name={t("listings")}>
            <StatList>
              <Stat label={t("draft")} value={formatCount(s.listings.draft, locale)} />
              <Stat label={t("available")} value={formatCount(s.listings.available, locale)} />
              <Stat label={t("reserved")} value={formatCount(s.listings.reserved, locale)} />
              <Stat label={t("sold")} value={formatCount(s.listings.sold, locale)} />
            </StatList>
          </Panel>
          <StatList className="rounded-[var(--radius)] bg-surface p-4">
            <Stat label={t("stockValue")} value={formatRm(s.stockValueSen, locale)} />
            <Stat label={t("openEnquiries")} value={formatCount(s.openEnquiries, locale)} href="/showroom/enquiries" />
          </StatList>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <h3 className="text-sm font-semibold">
            {s.months.length > 0
              ? t("salesIn", {
                  from: formatMonth(s.months[0]!.month, locale),
                  to: formatMonth(s.months.at(-1)!.month, locale),
                })
              : t("sales")}
          </h3>
          {sold.length === 0 ? (
            <MutedText>{t("noSales")}</MutedText>
          ) : (
            <ul className="flex flex-col divide-y divide-separator text-sm">
              {sold.map((m) => (
                <li key={m.month} className="flex flex-wrap justify-between gap-x-3 py-1.5">
                  <span>
                    {formatMonth(m.month, locale)} · {t("carsSold", { count: m.sales })}
                  </span>
                  <span className="tabular-nums">{formatRm(m.sen, locale)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Block>
  );
}
