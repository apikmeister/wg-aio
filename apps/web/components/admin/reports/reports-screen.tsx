"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Input, Label, TextField, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ALL_BRANCHES, BranchPicker } from "@/components/admin/branch-picker";
import { MutedText, Panel, Stat, StatList, useMethodName } from "@/components/admin/dashboard/parts";
import { QueryState } from "@/components/problem-state";
import { useBranches } from "@/components/staff/queries";
import { CardsSkeleton, EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { branchName, isDay, mytDay } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import type { Json } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatDay, formatFullDay, formatMonth, formatRm, formatRmOrDash } from "@/lib/format";
import { DAY_PRESETS, defaultMonths, isMonth, presetDays } from "@/lib/reports";
import type { DayPreset, DayRange, MonthRange } from "@/lib/reports";
import { ExportButton, FiguresTable, ReportBlock, useReport } from "./parts";

type Role = "owner" | "branch_manager";
type Payments = Json<"/api/admin/reports/payments", "get">;
type Reconciled = Payments["totals"];
type Method = Payments["branches"][number]["methods"][number];
type Void = Payments["branches"][number]["voids"][number];
// no Branch means every Branch, which only the Owner may ask for
type BranchQuery = { branchId?: string };
type Ranged = { from: string; to: string; asOf: string; live: boolean };

export function ReportsScreen({ role, preset = "last30" }: { role: Role; preset?: DayPreset }) {
  const t = useTranslations("reports");
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });
  const branches = useBranches();
  const loading = <CardsSkeleton label={t("loading")} heights={["h-24", "h-64", "h-40"]} />;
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
        <Reports
          owner={role === "owner"}
          today={mytDay(clock.data.now)}
          branches={branches.data.branches}
          startOn={preset}
        />
      )}
    </div>
  );
}

function Reports({
  owner,
  today,
  branches,
  startOn,
}: {
  owner: boolean;
  today: string;
  branches: AdminBranch[];
  startOn: DayPreset;
}) {
  const t = useTranslations("reports");
  const locale = useLocale();
  const [days, setDays] = useState<DayRange>(() => presetDays(today)[startOn]);
  // a preset replaces what's typed in the fields, so they start again from it
  const [picks, setPicks] = useState(0);
  const presets = presetDays(today);
  const preset = DAY_PRESETS.find((p) => presets[p].from === days.from && presets[p].to === days.to);
  const [branch, setBranch] = useState<string>(owner ? ALL_BRANCHES : branches[0]!.id);
  useLinkedReport();
  const branchQuery: BranchQuery = branch === ALL_BRANCHES ? {} : { branchId: branch };

  return (
    <>
      <div role="group" aria-label={t("range")} className="flex flex-col gap-3">
        <ToggleButtonGroup
          aria-label={t("presets.label")}
          size="sm"
          selectionMode="single"
          isDetached
          selectedKeys={preset ? [preset] : []}
          onSelectionChange={(keys) => {
            const [next] = keys;
            const found = DAY_PRESETS.find((p) => p === next);
            if (!found) return;
            setDays(presets[found]);
            setPicks((n) => n + 1);
          }}
          className="flex-wrap justify-start gap-2"
        >
          {DAY_PRESETS.map((p) => (
            <ToggleButton key={p} id={p}>
              {t(`presets.${p}`)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <RangeFields
          key={picks}
          kind="date"
          range={days}
          onChange={setDays}
          valid={isDay}
          labels={{ from: t("from"), to: t("to") }}
        />
        {owner ? (
          <BranchPicker
            label={t("branch")}
            value={branch}
            onChange={setBranch}
            branches={branches.map((b) => ({ id: b.id, name: branchName(b, locale) }))}
            allLabel={t("allBranches")}
          />
        ) : (
          <p className="text-sm">{t("ownBranch", { branch: branchName(branches[0]!, locale) })}</p>
        )}
      </div>
      <p className="text-sm text-muted">{t(owner ? "rangeAppliesOwner" : "rangeAppliesManager")}</p>
      <JumpTo owner={owner} />
      <Section id="payments">
        <PaymentsReport owner={owner} days={days} branchQuery={branchQuery} />
      </Section>
      <div className="grid gap-8 lg:grid-cols-2">
        <Section id="noShows">
          <NoShowsReport owner={owner} days={days} branchQuery={branchQuery} />
        </Section>
        {owner && (
          <Section id="liability">
            <PointsLiabilityReport />
          </Section>
        )}
        {owner && (
          <Section id="flows">
            <CrossCompanyReport days={days} />
          </Section>
        )}
        {owner && (
          <Section id="debt">
            <PointsDebtReport />
          </Section>
        )}
      </div>
      {owner && (
        <Section id="monthly">
          <PointsMonthlyReport today={today} />
        </Section>
      )}
    </>
  );
}

// a link to one Report stays on it while the page is still growing, until someone moves
function useLinkedReport() {
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => document.getElementById(window.location.hash.slice(1))?.scrollIntoView());
    const moves = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    const stop = () => {
      watch.disconnect();
      clearTimeout(limit);
      for (const move of moves) window.removeEventListener(move, stop);
    };
    const limit = setTimeout(stop, 10_000);
    for (const move of moves) window.addEventListener(move, stop, { passive: true });
    watch.observe(document.body);
    return stop;
  }, []);
}

type ReportId = "payments" | "noShows" | "liability" | "flows" | "debt" | "monthly";

const Section = ({ id, children }: { id: ReportId; children: ReactNode }) => (
  <div id={`report-${id}`} className="scroll-mt-24">
    {children}
  </div>
);

// a long page, so a way straight to each Report
function JumpTo({ owner }: { owner: boolean }) {
  const t = useTranslations("reports");
  const ids: ReportId[] = owner
    ? ["payments", "noShows", "liability", "flows", "debt", "monthly"]
    : ["payments", "noShows"];
  return (
    <nav aria-label={t("jumpTo")}>
      {/* one scrolling row on a phone, so the links don't push the Reports down */}
      <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:thin] sm:flex-wrap">
        {ids.map((id) => (
          <li key={id} className="shrink-0">
            <a
              href={`#report-${id}`}
              className="inline-flex min-h-9 items-center rounded-full whitespace-nowrap border border-border bg-surface px-3 text-sm hover:bg-default pointer-coarse:min-h-11"
            >
              {t(`${id}.title`)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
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

const formatRangeDay = (day: string, locale: string, { from, to }: Ranged) =>
  (from.slice(0, 4) === to.slice(0, 4) ? formatDay : formatFullDay)(day, locale);

function useRangeNote(show = formatRangeDay) {
  const t = useTranslations("reports");
  const locale = useLocale();
  return (r: Ranged) =>
    [
      `${show(r.from, locale, r)} – ${show(r.to, locale, r)}`,
      r.live ? t("live", { time: formatMyt(r.asOf, locale) }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
}

function useAsOfNote() {
  const t = useTranslations("reports");
  const locale = useLocale();
  return (r: { asOf: string }) => t("asOf", { time: formatMyt(r.asOf, locale) });
}

const csvName = (report: string, range: { from: string; to: string }, branchQuery: BranchQuery = {}) =>
  `wg-${report}-${range.from}-to-${range.to}${branchQuery.branchId ? "-branch" : ""}.csv`;

// the server's own figures say whether anything moved; nothing is added up here
const isQuiet = (s: Reconciled, voids: Void[] = []) =>
  s.paidSen === 0 && s.refundedSen === 0 && s.voidedSen === 0 && s.replacementSen === 0 && voids.length === 0;

type Column = "net" | "taken" | "refunded" | "voided" | "replaced";

// the same columns as the dashboard and Today's takings: Net first, and a column that's empty all the way down left out
function useReconciledRows() {
  const methodName = useMethodName();
  const t = useTranslations("reports");
  const locale = useLocale();
  const figure: Record<Column, (s: Reconciled) => string> = {
    net: (s) => formatRm(s.netSen, locale),
    taken: (s) => formatRm(s.paidSen, locale),
    refunded: (s) => formatRmOrDash(s.refundedSen, locale),
    voided: (s) => formatRmOrDash(s.voidedSen, locale),
    replaced: (s) => formatRmOrDash(s.replacementSen, locale),
  };
  return (methods: Method[], totals: Reconciled, noBranch = false) => {
    const all = [...methods, totals];
    const any = (pick: (s: Reconciled) => number) => all.some((s) => pick(s) !== 0);
    const columns: Column[] = [
      "net",
      ...(any((s) => s.refundedSen) ? (["taken", "refunded"] as const) : []),
      ...(any((s) => s.voidedSen) ? (["voided"] as const) : []),
      ...(any((s) => s.replacementSen) ? (["replaced"] as const) : []),
    ];
    const cells = (s: Reconciled) => columns.map((c) => figure[c](s));
    return {
      head: [t("method"), ...columns.map((c) => t(c))],
      rows: methods.map((m) => ({ key: m.method, cells: [methodName(m.method, noBranch), ...cells(m)] })),
      total: [t("total"), ...cells(totals)],
    };
  };
}

function PaymentsReport({ owner, days, branchQuery }: { owner: boolean; days: DayRange; branchQuery: BranchQuery }) {
  const t = useTranslations("reports");
  const locale = useLocale();
  const rangeNote = useRangeNote();
  const tableOf = useReconciledRows();
  const query = { ...days, ...branchQuery };
  const report = useReport(["payments", query], () => api.GET("/api/admin/reports/payments", { params: { query } }));
  const title = t("payments.title");
  const reconciled = (label: string, methods: Method[], totals: Reconciled, noBranch = false) => {
    const table = tableOf(methods, totals, noBranch);
    return (
      <FiguresTable
        label={label}
        head={table.head}
        rows={table.rows}
        total={table.total}
        minWidth="sm:min-w-[32rem]"
        lead
      />
    );
  };
  return (
    <ReportBlock
      title={title}
      report={report}
      note={rangeNote}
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
      {(data) => {
        const noBranch = data.noBranch && !isQuiet(data.noBranch.totals) ? data.noBranch : null;
        if (
          isQuiet(
            data.totals,
            data.branches.flatMap((b) => b.voids),
          ) &&
          !noBranch
        ) {
          return <MutedText>{t("payments.empty")}</MutedText>;
        }
        return (
          <div className="flex flex-col gap-3">
            {data.branches.map((b) => {
              const name = branchName(b.branch, locale);
              return (
                <Panel key={b.branch.id} name={name}>
                  {isQuiet(b.totals, b.voids) ? (
                    <MutedText>{t("payments.nothingAtBranch")}</MutedText>
                  ) : (
                    reconciled(name, b.methods, b.totals)
                  )}
                  {b.voids.length > 0 && <Voids label={t("payments.voidsAt", { branch: name })} voids={b.voids} />}
                </Panel>
              );
            })}
            {noBranch && (
              <Panel name={t("payments.noBranch")}>
                {reconciled(t("payments.noBranch"), noBranch.methods, noBranch.totals, true)}
              </Panel>
            )}
            {!query.branchId && (
              <Panel name={t("allBranches")}>
                <AllBranches totals={tableOf([], data.totals)} />
              </Panel>
            )}
          </div>
        );
      }}
    </ReportBlock>
  );
}

// the Branches together: one line of figures, no table for a single row
function AllBranches({ totals }: { totals: { head: string[]; total: string[] } }) {
  return (
    <StatList>
      {totals.head.slice(1).map((label, i) => (
        <Stat key={label} label={label} value={totals.total[i + 1]!} />
      ))}
    </StatList>
  );
}

// each voided payment next to the one taken again for it
function Voids({ label, voids }: { label: string; voids: Void[] }) {
  const t = useTranslations("reports.payments");
  const tMethod = useMethodName();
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
  const report = useReport(["no-shows", query], () => api.GET("/api/admin/reports/no-shows", { params: { query } }));
  const title = t("noShows.title");
  const figures = (s: { noShows: number; depositsKeptSen: number; depositsRefundedSen: number }) => [
    formatCount(s.noShows, locale),
    formatRmOrDash(s.depositsKeptSen, locale),
    formatRmOrDash(s.depositsRefundedSen, locale),
  ];
  return (
    <ReportBlock
      title={title}
      report={report}
      note={rangeNote}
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
      {({ branches, totals }) =>
        totals.noShows === 0 && totals.depositsKeptSen === 0 && totals.depositsRefundedSen === 0 ? (
          <MutedText>{t("noShows.empty")}</MutedText>
        ) : (
          <FiguresTable
            label={title}
            head={[t("branch"), t("noShows.count"), t("noShows.kept"), t("noShows.refunded")]}
            rows={branches.map((b) => ({ key: b.branch.id, cells: [branchName(b.branch, locale), ...figures(b)] }))}
            total={[t("total"), ...figures(totals)]}
          />
        )
      }
    </ReportBlock>
  );
}

function PointsLiabilityReport() {
  const t = useTranslations("reports");
  const locale = useLocale();
  const asOfNote = useAsOfNote();
  const report = useReport(["points-liability"], () => api.GET("/api/admin/reports/points-liability"));
  const title = t("liability.title");
  return (
    <ReportBlock title={title} report={report} note={asOfNote}>
      {({ companies, totals }) =>
        companies.length === 0 ? (
          <MutedText>{t("liability.empty")}</MutedText>
        ) : (
          <FiguresTable
            label={title}
            head={[t("company"), t("points"), t("inRm")]}
            rows={companies.map((c) => ({
              key: c.company.id,
              cells: [c.company.name, formatCount(c.points, locale), formatRm(c.sen, locale)],
            }))}
            total={[t("total"), formatCount(totals.points, locale), formatRm(totals.sen, locale)]}
            minWidth="sm:min-w-[20rem]"
          />
        )
      }
    </ReportBlock>
  );
}

function CrossCompanyReport({ days }: { days: DayRange }) {
  const t = useTranslations("reports");
  const locale = useLocale();
  const rangeNote = useRangeNote();
  const report = useReport(["cross-company", days], () =>
    api.GET("/api/admin/reports/cross-company", { params: { query: days } }),
  );
  const title = t("flows.title");
  return (
    <ReportBlock
      title={title}
      report={report}
      note={rangeNote}
      action={
        <ExportButton
          label={title}
          file={csvName("cross-company", days)}
          run={() => api.GET("/api/admin/reports/cross-company/export", { params: { query: days }, parseAs: "blob" })}
        />
      }
    >
      {({ flows }) =>
        flows.length === 0 ? (
          <MutedText>{t("flows.empty")}</MutedText>
        ) : (
          <FiguresTable
            label={title}
            head={[t("flows.from"), t("flows.to"), t("points"), t("inRm")]}
            rows={flows.map((f) => ({
              key: `${f.from.id}-${f.to.id}`,
              cells: [f.from.name, f.to.name, formatCount(f.points, locale), formatRmOrDash(f.sen, locale)],
            }))}
          />
        )
      }
    </ReportBlock>
  );
}

function PointsDebtReport() {
  const t = useTranslations("reports");
  const locale = useLocale();
  const asOfNote = useAsOfNote();
  const report = useReport(["points-debt"], () => api.GET("/api/admin/reports/points-debt"));
  return (
    <ReportBlock title={t("debt.title")} report={report} note={asOfNote}>
      {(debt) => (
        <Panel name={t("debt.outstanding")}>
          <StatList>
            <Stat label={t("debt.customers")} value={formatCount(debt.customers, locale)} />
            <Stat label={t("points")} value={formatCount(debt.points, locale)} />
            <Stat label={t("inRm")} value={formatRm(debt.sen, locale)} />
          </StatList>
        </Panel>
      )}
    </ReportBlock>
  );
}

function PointsMonthlyReport({ today }: { today: string }) {
  const t = useTranslations("reports");
  const locale = useLocale();
  const rangeNote = useRangeNote(formatMonth);
  const [months, setMonths] = useState<MonthRange>(() => defaultMonths(today));
  const report = useReport(["points-monthly", months], () =>
    api.GET("/api/admin/reports/points-monthly", { params: { query: months } }),
  );
  const title = t("monthly.title");
  const figures = (s: { issued: number; spent: number; expired: number; clawedBack: number }) =>
    [s.issued, s.spent, s.expired, s.clawedBack].map((n) => formatCount(n, locale));
  return (
    <ReportBlock
      title={title}
      report={report}
      note={rangeNote}
      action={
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
              api.GET("/api/admin/reports/points-monthly/export", { params: { query: months }, parseAs: "blob" })
            }
          />
        </div>
      }
    >
      {(data) =>
        data.months.length === 0 ? (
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
            minWidth="sm:min-w-[32rem]"
          />
        )
      }
    </ReportBlock>
  );
}
