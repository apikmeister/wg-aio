"use client";

import { useState } from "react";
import { Input, Label, TextField, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Block, MutedText, Panel, Stat } from "@/components/admin/dashboard/parts";
import { QueryState } from "@/components/problem-state";
import { useBranches } from "@/components/staff/queries";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { branchName, isDay, mytDay } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import type { Json } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatDay, formatMonth, formatRm, formatRmOrDash } from "@/lib/format";
import { defaultDays, defaultMonths, isMonth } from "@/lib/reports";
import type { DayRange, MonthRange } from "@/lib/reports";
import { ExportButton, FiguresTable, ReportState, ReportsSkeleton } from "./parts";

type Role = "owner" | "branch_manager";
type Payments = Json<"/api/admin/reports/payments", "get">;
type Reconciled = Payments["totals"];
type Method = Payments["branches"][number]["methods"][number];
type Void = Payments["branches"][number]["voids"][number];
// no Branch means every Branch, which only the Owner may ask for
type BranchQuery = { branchId?: string };

const ALL = "all";

export function ReportsScreen({ role }: { role: Role }) {
  const t = useTranslations("reports");
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });
  const branches = useBranches();
  const loading = <ReportsSkeleton label={t("loading")} />;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t(role === "owner" ? "leadOwner" : "leadManager")}</p>
      </div>
      {!clock.data ? (
        <QueryState query={clock} skeleton={loading} />
      ) : !branches.data ? (
        <QueryState query={branches} skeleton={loading} />
      ) : branches.data.branches.length === 0 ? (
        <EmptyState title={t("noBranch")} />
      ) : (
        <Reports owner={role === "owner"} today={mytDay(clock.data.now)} branches={branches.data.branches} />
      )}
    </div>
  );
}

function Reports({ owner, today, branches }: { owner: boolean; today: string; branches: AdminBranch[] }) {
  const t = useTranslations("reports");
  const locale = useLocale();
  const [days, setDays] = useState<DayRange>(() => defaultDays(today));
  const [branch, setBranch] = useState<string>(owner ? ALL : branches[0]!.id);
  const branchQuery: BranchQuery = branch === ALL ? {} : { branchId: branch };

  return (
    <>
      <div role="group" aria-label={t("range")} className="flex flex-col gap-3">
        <RangeFields
          kind="date"
          range={days}
          onChange={setDays}
          valid={isDay}
          labels={{ from: t("from"), to: t("to") }}
        />
        {owner ? (
          <div className="flex flex-col gap-1.5">
            <span id="reports-branch" className="text-sm font-medium">
              {t("branch")}
            </span>
            <ToggleButtonGroup
              aria-labelledby="reports-branch"
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[branch]}
              onSelectionChange={(keys) => {
                const [picked] = keys;
                if (picked !== undefined) setBranch(String(picked));
              }}
              className="flex-wrap"
            >
              <ToggleButton id={ALL}>{t("allBranches")}</ToggleButton>
              {branches.map((b) => (
                <ToggleButton key={b.id} id={b.id}>
                  {branchName(b, locale)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </div>
        ) : (
          <p className="text-sm">{t("ownBranch", { branch: branchName(branches[0]!, locale) })}</p>
        )}
      </div>
      <PaymentsReport owner={owner} days={days} branchQuery={branchQuery} />
      <div className="grid gap-8 lg:grid-cols-2">
        <NoShowsReport owner={owner} days={days} branchQuery={branchQuery} />
        {owner && <PointsLiabilityReport />}
        {owner && <CrossCompanyReport days={days} />}
        {owner && <PointsDebtReport />}
      </div>
      {owner && <PointsMonthlyReport today={today} />}
    </>
  );
}

function RangeFields({
  kind,
  range,
  onChange,
  valid,
  labels,
}: {
  kind: "date" | "month";
  range: { from: string; to: string };
  onChange: (range: { from: string; to: string }) => void;
  valid: (v: string) => boolean;
  labels: { from: string; to: string };
}) {
  // what's typed shows at once; only a whole date goes to the server
  const [typed, setTyped] = useState(range);
  const change = (key: "from" | "to") => (v: string) => {
    setTyped({ ...typed, [key]: v });
    if (valid(v)) onChange({ ...range, [key]: v });
  };
  return (
    <div className="grid grid-cols-2 gap-3 sm:flex">
      <TextField value={typed.from} onChange={change("from")} className="min-w-0 sm:w-44">
        <Label>{labels.from}</Label>
        <Input type={kind} />
      </TextField>
      <TextField value={typed.to} onChange={change("to")} className="min-w-0 sm:w-44">
        <Label>{labels.to}</Label>
        <Input type={kind} />
      </TextField>
    </div>
  );
}

function useRangeNote() {
  const t = useTranslations("reports");
  const locale = useLocale();
  return (r: { from: string; to: string; asOf: string; live: boolean }, show = formatDay) =>
    [`${show(r.from, locale)} – ${show(r.to, locale)}`, r.live ? t("live", { time: formatMyt(r.asOf, locale) }) : null]
      .filter(Boolean)
      .join(" · ");
}

const csvName = (report: string, range: { from: string; to: string }, branchQuery: BranchQuery = {}) =>
  `wg-${report}-${range.from}-to-${range.to}${branchQuery.branchId ? "-branch" : ""}.csv`;

function useReconciledRows() {
  const tMethod = useTranslations("dashboard.methods");
  const t = useTranslations("reports");
  const locale = useLocale();
  const figures = (s: Reconciled) => [
    formatRm(s.paidSen, locale),
    formatRmOrDash(s.refundedSen, locale),
    formatRm(s.netSen, locale),
    formatRmOrDash(s.voidedSen, locale),
    formatRmOrDash(s.replacementSen, locale),
  ];
  return {
    head: [t("method"), t("taken"), t("refunded"), t("net"), t("voided"), t("replaced")],
    rows: (methods: Method[]) => methods.map((m) => ({ key: m.method, cells: [tMethod(m.method), ...figures(m)] })),
    total: (s: Reconciled) => [t("total"), ...figures(s)],
  };
}

function PaymentsReport({ owner, days, branchQuery }: { owner: boolean; days: DayRange; branchQuery: BranchQuery }) {
  const t = useTranslations("reports");
  const locale = useLocale();
  const rangeNote = useRangeNote();
  const table = useReconciledRows();
  const query = { ...days, ...branchQuery };
  const report = useQuery({
    queryKey: ["admin", "reports", "payments", query],
    queryFn: () => dataOrThrow(api.GET("/api/admin/reports/payments", { params: { query } })),
  });
  const title = t("payments.title");
  const data = report.data;
  return (
    <Block
      title={title}
      note={data && rangeNote(data)}
      action={
        owner && (
          <ExportButton
            label={title}
            file={csvName("payments", days, branchQuery)}
            run={() => api.GET("/api/admin/reports/payments/export", { params: { query }, parseAs: "blob" })}
          />
        )
      }
    >
      {!data ? (
        <ReportState query={report} label={title} />
      ) : data.branches.length === 0 && !data.noBranch ? (
        <MutedText>{t("payments.empty")}</MutedText>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {data.branches.map((b) => {
            const name = branchName(b.branch, locale);
            return (
              <Panel key={b.branch.id} name={name}>
                <FiguresTable
                  label={name}
                  head={table.head}
                  rows={table.rows(b.methods)}
                  total={table.total(b.totals)}
                  minWidth="min-w-[32rem]"
                />
                {b.voids.length > 0 && <Voids label={t("payments.voidsAt", { branch: name })} voids={b.voids} />}
              </Panel>
            );
          })}
          {data.noBranch && (
            <Panel name={t("payments.noBranch")}>
              <FiguresTable
                label={t("payments.noBranch")}
                head={table.head}
                rows={table.rows(data.noBranch.methods)}
                total={table.total(data.noBranch.totals)}
                minWidth="min-w-[32rem]"
              />
            </Panel>
          )}
          {!query.branchId && (
            <Panel name={t("allBranches")}>
              <FiguresTable
                label={t("allBranches")}
                head={table.head}
                rows={[]}
                total={table.total(data.totals)}
                minWidth="min-w-[32rem]"
              />
            </Panel>
          )}
        </div>
      )}
    </Block>
  );
}

// each voided payment next to the one taken again for it
function Voids({ label, voids }: { label: string; voids: Void[] }) {
  const t = useTranslations("reports.payments");
  const tMethod = useTranslations("dashboard.methods");
  const locale = useLocale();
  return (
    <ul aria-label={label} className="flex flex-col gap-2 border-t border-separator pt-3">
      {voids.map(({ jobCode, voided, replacement }) => (
        <li key={voided.id} className="flex flex-col gap-0.5 text-sm">
          <span className="flex flex-wrap gap-x-2">
            <span className="font-semibold">
              {t("voidedPayment", { method: tMethod(voided.method), amount: formatRm(voided.amountSen, locale) })}
            </span>
            {jobCode && <span className="font-mono text-xs leading-5 text-muted">{jobCode}</span>}
            <span className="text-muted tabular-nums">{formatMyt(voided.paidAt, locale)}</span>
          </span>
          <span className="break-words">{voided.reason}</span>
          <span className="text-muted">
            {voided.approvedBy
              ? t("voidedApproved", { by: voided.voidedBy ?? t("someone"), approver: voided.approvedBy })
              : t("voidedBy", { by: voided.voidedBy ?? t("someone") })}
          </span>
          <span>
            {replacement
              ? t(replacement.status === "voided" ? "replacementVoided" : "replacement", {
                  method: tMethod(replacement.method),
                  amount: formatRm(replacement.amountSen, locale),
                  time: formatMyt(replacement.paidAt, locale),
                })
              : t("notReplaced")}
          </span>
        </li>
      ))}
    </ul>
  );
}

function NoShowsReport({ owner, days, branchQuery }: { owner: boolean; days: DayRange; branchQuery: BranchQuery }) {
  const t = useTranslations("reports");
  const locale = useLocale();
  const rangeNote = useRangeNote();
  const query = { ...days, ...branchQuery };
  const report = useQuery({
    queryKey: ["admin", "reports", "no-shows", query],
    queryFn: () => dataOrThrow(api.GET("/api/admin/reports/no-shows", { params: { query } })),
  });
  const title = t("noShows.title");
  const data = report.data;
  const figures = (s: { noShows: number; depositsKeptSen: number; depositsRefundedSen: number }) => [
    formatCount(s.noShows, locale),
    formatRmOrDash(s.depositsKeptSen, locale),
    formatRmOrDash(s.depositsRefundedSen, locale),
  ];
  return (
    <Block
      title={title}
      note={data && rangeNote(data)}
      action={
        owner && (
          <ExportButton
            label={title}
            file={csvName("no-shows", days, branchQuery)}
            run={() => api.GET("/api/admin/reports/no-shows/export", { params: { query }, parseAs: "blob" })}
          />
        )
      }
    >
      {!data ? (
        <ReportState query={report} label={title} />
      ) : data.branches.length === 0 ? (
        <MutedText>{t("noShows.empty")}</MutedText>
      ) : (
        <FiguresTable
          label={title}
          head={[t("branch"), t("noShows.count"), t("noShows.kept"), t("noShows.refunded")]}
          rows={data.branches.map((b) => ({
            key: b.branch.id,
            cells: [branchName(b.branch, locale), ...figures(b)],
          }))}
          total={[t("total"), ...figures(data.totals)]}
        />
      )}
    </Block>
  );
}

function PointsLiabilityReport() {
  const t = useTranslations("reports");
  const locale = useLocale();
  const report = useQuery({
    queryKey: ["admin", "reports", "points-liability"],
    queryFn: () => dataOrThrow(api.GET("/api/admin/reports/points-liability")),
  });
  const title = t("liability.title");
  const data = report.data;
  return (
    <Block title={title} note={data && t("asOf", { time: formatMyt(data.asOf, locale) })}>
      {!data ? (
        <ReportState query={report} label={title} />
      ) : data.companies.length === 0 ? (
        <MutedText>{t("liability.empty")}</MutedText>
      ) : (
        <FiguresTable
          label={title}
          head={[t("company"), t("points"), t("inRm")]}
          rows={data.companies.map((c) => ({
            key: c.company.id,
            cells: [c.company.name, formatCount(c.points, locale), formatRm(c.sen, locale)],
          }))}
          total={[t("total"), formatCount(data.totals.points, locale), formatRm(data.totals.sen, locale)]}
          minWidth="min-w-[20rem]"
        />
      )}
    </Block>
  );
}

function CrossCompanyReport({ days }: { days: DayRange }) {
  const t = useTranslations("reports");
  const locale = useLocale();
  const rangeNote = useRangeNote();
  const report = useQuery({
    queryKey: ["admin", "reports", "cross-company", days],
    queryFn: () => dataOrThrow(api.GET("/api/admin/reports/cross-company", { params: { query: days } })),
  });
  const title = t("flows.title");
  const data = report.data;
  return (
    <Block
      title={title}
      note={data && rangeNote(data)}
      action={
        <ExportButton
          label={title}
          file={csvName("cross-company", days)}
          run={() =>
            api.GET("/api/admin/reports/cross-company/export", {
              params: { query: days },
              parseAs: "blob",
            })
          }
        />
      }
    >
      {!data ? (
        <ReportState query={report} label={title} />
      ) : data.flows.length === 0 ? (
        <MutedText>{t("flows.empty")}</MutedText>
      ) : (
        <FiguresTable
          label={title}
          head={[t("flows.from"), t("flows.to"), t("points"), t("inRm")]}
          rows={data.flows.map((f) => ({
            key: `${f.from.id}-${f.to.id}`,
            cells: [f.from.name, f.to.name, formatCount(f.points, locale), formatRmOrDash(f.sen, locale)],
          }))}
        />
      )}
    </Block>
  );
}

function PointsDebtReport() {
  const t = useTranslations("reports");
  const locale = useLocale();
  const report = useQuery({
    queryKey: ["admin", "reports", "points-debt"],
    queryFn: () => dataOrThrow(api.GET("/api/admin/reports/points-debt")),
  });
  const title = t("debt.title");
  const data = report.data;
  return (
    <Block title={title} note={data && t("asOf", { time: formatMyt(data.asOf, locale) })}>
      {!data ? (
        <ReportState query={report} label={title} />
      ) : (
        <Panel name={t("debt.outstanding")}>
          <dl className="flex flex-wrap gap-x-6 gap-y-3">
            <Stat label={t("debt.customers")} value={formatCount(data.customers, locale)} />
            <Stat label={t("points")} value={formatCount(data.points, locale)} />
            <Stat label={t("inRm")} value={formatRm(data.sen, locale)} />
          </dl>
        </Panel>
      )}
    </Block>
  );
}

function PointsMonthlyReport({ today }: { today: string }) {
  const t = useTranslations("reports");
  const locale = useLocale();
  const rangeNote = useRangeNote();
  const [months, setMonths] = useState<MonthRange>(() => defaultMonths(today));
  const report = useQuery({
    queryKey: ["admin", "reports", "points-monthly", months],
    queryFn: () => dataOrThrow(api.GET("/api/admin/reports/points-monthly", { params: { query: months } })),
  });
  const title = t("monthly.title");
  const data = report.data;
  const figures = (s: { issued: number; spent: number; expired: number; clawedBack: number }) =>
    [s.issued, s.spent, s.expired, s.clawedBack].map((n) => formatCount(n, locale));
  return (
    <Block title={title} note={data && rangeNote(data, formatMonth)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div role="group" aria-label={t("monthRange")}>
          <RangeFields
            kind="month"
            range={months}
            onChange={setMonths}
            valid={isMonth}
            labels={{ from: t("fromMonth"), to: t("toMonth") }}
          />
        </div>
        <ExportButton
          label={title}
          file={csvName("points-monthly", months)}
          run={() =>
            api.GET("/api/admin/reports/points-monthly/export", {
              params: { query: months },
              parseAs: "blob",
            })
          }
        />
      </div>
      {!data ? (
        <ReportState query={report} label={title} />
      ) : data.months.length === 0 ? (
        <MutedText>{t("monthly.empty")}</MutedText>
      ) : (
        <FiguresTable
          label={title}
          head={[
            t("monthly.month"),
            t("monthly.issued"),
            t("monthly.spent"),
            t("monthly.expired"),
            t("monthly.clawedBack"),
          ]}
          rows={data.months.map((m) => ({ key: m.month, cells: [formatMonth(m.month, locale), ...figures(m)] }))}
          total={[t("total"), ...figures(data.totals)]}
          minWidth="min-w-[32rem]"
        />
      )}
    </Block>
  );
}
