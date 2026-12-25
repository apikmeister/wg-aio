"use client";

import { Chip } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { formatCount, formatDay, formatMonth, formatPercent, formatRm, formatRmOrDash } from "@/lib/format";
import { Block, MutedText, Panel, Stat, StatList } from "./parts";
import type { Dashboard, ViewProps } from "./types";

const TIERS = ["silver", "gold", "platinum", "black"] as const;

export function NoShows({ view }: ViewProps) {
  const t = useTranslations("dashboard.noShows");
  const locale = useLocale();
  const { from, to, branches } = view.data.noShows;
  const rows = view.pickBranches(branches);
  return (
    <Block title={t("title")} note={`${formatDay(from, locale)} – ${formatDay(to, locale)}`}>
      {rows.length === 0 ? (
        <MutedText>{t("empty")}</MutedText>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {rows.map((b) => (
            <Panel key={b.branchId} name={view.branchName(b.branchId)}>
              {b.noShows === 0 && b.depositsKeptSen === 0 && b.depositsRefundedSen === 0 ? (
                <MutedText>{t("none")}</MutedText>
              ) : (
                <StatList>
                  <Stat label={t("count")} value={formatCount(b.noShows, locale)} />
                  <Stat label={t("kept")} value={formatRmOrDash(b.depositsKeptSen, locale)} />
                  <Stat label={t("refunded")} value={formatRmOrDash(b.depositsRefundedSen, locale)} />
                </StatList>
              )}
            </Panel>
          ))}
        </div>
      )}
    </Block>
  );
}

export function BaysAndJobs({ view }: ViewProps) {
  const t = useTranslations("dashboard.bays");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  const rows = view.pickBranches(view.data.baysAndJobs.branches);
  return (
    <Block title={t("title")} note={formatMonth(view.data.baysAndJobs.month, locale)}>
      {rows.length === 0 ? (
        <MutedText>{t("empty")}</MutedText>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {rows.map((b) => (
            <Panel key={b.branchId} name={view.branchName(b.branchId)}>
              <StatList>
                <Stat label={t("bayUse")} value={formatPercent(b.bayUsePercent, locale)} />
                <Stat label={t("collected")} value={formatCount(b.jobsCollected, locale)} />
              </StatList>
              {b.open.length === 0 ? (
                <MutedText>{t("noneOpen")}</MutedText>
              ) : (
                <ul aria-label={t("open")} className="flex flex-wrap gap-1.5">
                  {b.open.map((o) => (
                    <li key={o.step}>
                      <Chip size="sm" variant="soft">
                        {tStep(o.step)} · {formatCount(o.jobs, locale)}
                      </Chip>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          ))}
        </div>
      )}
    </Block>
  );
}

export function PointsOwed({ view }: ViewProps) {
  const t = useTranslations("dashboard.points");
  const tWhole = useTranslations("dashboard");
  const locale = useLocale();
  const { companies, flows } = view.data.pointsOwed;
  const company = (code: string) => companies.find((c) => c.code === code)?.name ?? code;
  return (
    <Block
      title={t("title")}
      note={[t("now"), view.isAllBranches ? null : tWhole("wholeBusiness")].filter(Boolean).join(" · ")}
    >
      {companies.length === 0 ? (
        <MutedText>{t("empty")}</MutedText>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {companies.map((c) => (
              <Panel key={c.companyId} name={c.name}>
                <StatList>
                  <Stat label={t("points")} value={formatCount(c.points, locale)} />
                  <Stat label={t("inRm")} value={formatRm(c.sen, locale)} />
                </StatList>
              </Panel>
            ))}
          </div>
          {flows.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <h3 className="text-sm font-semibold">{t("flows")}</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {flows.map((f) => (
                  <li key={`${f.from}-${f.to}`} className="flex flex-wrap justify-between gap-x-3">
                    <span className="min-w-0">
                      {company(f.from)} → {company(f.to)}
                    </span>
                    <span className="tabular-nums">{t("pointsCount", { count: f.points })}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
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
                <li key={p.customerId} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate">{p.name}</span>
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

type PointsMoved = Dashboard["club"]["thisMonth"];

function PointsMovedPanel({ label, moved }: { label: string; moved: PointsMoved }) {
  const t = useTranslations("dashboard.club");
  const locale = useLocale();
  return (
    <Panel name={label}>
      <StatList>
        <Stat label={t("issued")} value={formatCount(moved.issued, locale)} />
        <Stat label={t("spent")} value={formatCount(moved.spent, locale)} />
        <Stat label={t("expired")} value={formatCount(moved.expired, locale)} />
        <Stat label={t("clawedBack")} value={formatCount(moved.clawedBack, locale)} />
      </StatList>
    </Panel>
  );
}

export function Club({ view }: ViewProps) {
  const t = useTranslations("dashboard.club");
  const tWhole = useTranslations("dashboard");
  const locale = useLocale();
  const { thisMonth, sinceStart, outstanding, month } = view.data.club;
  return (
    <Block title={t("title")} note={view.isAllBranches ? undefined : tWhole("wholeBusiness")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <PointsMovedPanel label={t("inMonth", { month: formatMonth(month, locale) })} moved={thisMonth} />
        <PointsMovedPanel label={t("sinceStart")} moved={sinceStart} />
      </div>
      <StatList className="rounded-[var(--radius)] bg-surface p-4">
        <Stat label={t("outstanding")} value={formatCount(outstanding.points, locale)} />
        <Stat label={t("outstandingRm")} value={formatRm(outstanding.sen, locale)} />
      </StatList>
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
    <Block title={t("title")} note={view.isAllBranches ? undefined : tWhole("wholeBusiness")}>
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
        <Stat label={t("openEnquiries")} value={formatCount(s.openEnquiries, locale)} />
      </StatList>
      <div className="flex flex-col gap-1.5">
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
    </Block>
  );
}
