"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import { Button, Card, Chip, Disclosure } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ALL_BRANCHES as ALL, BranchPicker } from "@/components/admin/branch-picker";
import { WaitingForYou } from "@/components/admin/waiting";
import { ProblemState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatFullDay, formatPercent, formatRm, formatRmOrDash, formatWeekday } from "@/lib/format";
import { BaysAndJobs, CrossCompany, Customers, NoShows, PointsOwed, Showroom } from "./blocks";
import { Block, MutedText, Panel, Stat, StatList, wayOf } from "./parts";
import { Revenue } from "./revenue";
import { DashboardSkeleton } from "./skeleton";
import { TakingsTable } from "./takings-table";
import type { Dashboard, DashboardView, Takings, ViewProps } from "./types";

export function OwnerDashboard() {
  return (
    <div className="flex flex-col gap-8">
      <WaitingForYou />
      <Figures />
    </div>
  );
}

function Figures() {
  const t = useTranslations("dashboard");
  const dashboard = useQuery({
    queryKey: ["admin", "dashboard"],
    queryFn: () => dataOrThrow(api.GET("/api/admin/dashboard")),
  });

  if (dashboard.isPending) return <DashboardSkeleton label={t("loading")} />;
  if (dashboard.isError) {
    if (problemInfo(dashboard.error).slug === "forbidden") return <EmptyState title={t("refused")} />;
    return <ProblemState error={dashboard.error} onRetry={() => void dashboard.refetch()} />;
  }
  if (dashboard.data.branches.length === 0) return <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  return <Loaded data={dashboard.data} />;
}

function Loaded({ data }: { data: Dashboard }) {
  const t = useTranslations("dashboard");
  const locale = useLocale();
  const [branch, setBranch] = useState<string>(ALL);
  const isAllBranches = branch === ALL;
  // only narrows what's shown; the numbers are the backend's
  const branches = isAllBranches ? data.branches : data.branches.filter((b) => b.id === branch);
  const shownIds = new Set(branches.map((b) => b.id));
  const view: DashboardView = {
    data,
    branches,
    isAllBranches,
    branchName: (id) => data.branches.find((b) => b.id === id)?.name ?? "",
    pickBranches: (rows) => rows.filter((r) => shownIds.has(r.branchId)),
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <BranchPicker
          label={t("branch")}
          value={branch}
          onChange={setBranch}
          branches={data.branches}
          allLabel={t("allBranches")}
        />
        <p className="text-xs text-muted">{t("asOf", { time: formatMyt(data.asOf, locale) })}</p>
      </div>
      <Yesterday view={view} />
      <Today view={view} />
      <Revenue view={view} />
      <CrossCompany view={view} />
      <MoreFigures>
        <NoShows view={view} />
        <BaysAndJobs view={view} />
        <PointsOwed view={view} />
        <Customers view={view} />
        <div className="min-w-0 lg:col-span-2">
          <Showroom view={view} />
        </div>
      </MoreFigures>
    </div>
  );
}

// on a phone the money comes first and the rest waits behind one button; a laptop has room for all of it
function MoreFigures({ children }: { children: ReactNode }) {
  const t = useTranslations("dashboard");
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="flex flex-col gap-4">
      <Button
        variant="secondary"
        className="h-auto min-h-10 self-start py-2 text-start whitespace-normal lg:hidden"
        aria-expanded={open}
        aria-controls={id}
        onPress={() => setOpen((o) => !o)}
      >
        {t(open ? "fewerFigures" : "moreFigures")}
      </Button>
      <div id={id} className={`${open ? "grid" : "hidden"} gap-8 lg:grid lg:grid-cols-2`}>
        {children}
      </div>
    </div>
  );
}

function ClosedChip() {
  const t = useTranslations("dashboard");
  return (
    <Chip size="sm" variant="soft">
      {t("closed")}
    </Chip>
  );
}

function Today({ view }: ViewProps) {
  const t = useTranslations("dashboard.today");
  const locale = useLocale();
  const rows = view.pickBranches(view.data.today.branches);
  return (
    <Block title={t("title")}>
      {rows.length === 0 ? (
        <MutedText>{t("empty")}</MutedText>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {rows.map((b) => (
            <Panel
              key={b.branchId}
              name={view.branchName(b.branchId)}
              aside={b.closed ? <ClosedChip /> : undefined}
              href={`/board?${new URLSearchParams({ branch: b.branchId })}`}
            >
              <StatList>
                <Stat label={t("bookings")} value={formatCount(b.bookings, locale)} />
                <Stat label={t("bayUse")} value={formatPercent(b.bayUsePercent, locale)} />
              </StatList>
            </Panel>
          ))}
        </div>
      )}
    </Block>
  );
}

// a Branch's day against its usual one, marked when it took less than half
function AgainstUsual({ percent, farBelow }: { percent: number; farBelow: boolean }) {
  const t = useTranslations("dashboard.yesterday");
  const locale = useLocale();
  const words = t("usual", { way: wayOf(percent), percent: formatPercent(Math.abs(percent), locale) });
  if (!farBelow) return <span className="text-xs text-muted">{words}</span>;
  return (
    <Chip size="sm" variant="soft" color="warning">
      {words}
    </Chip>
  );
}

// the one figure first: what came in, then where, then the method-by-method detail for whoever wants it
function Yesterday({ view }: ViewProps) {
  const t = useTranslations("dashboard.yesterday");
  const locale = useLocale();
  const { yesterday, usualYesterday } = view.data;
  const rows = view.pickBranches(yesterday.branches);
  const one = view.isAllBranches ? undefined : rows[0];
  const noBranch = view.isAllBranches && yesterday.noBranch.takings.length > 0;
  const usualAt = (branchId: string) => usualYesterday.branches.find((b) => b.branchId === branchId);
  const usual = one ? usualAt(one.branchId) : usualYesterday;
  const usualNote =
    usual && usual.percent !== null && usual.sen !== null
      ? [
          t("usualDay", {
            way: wayOf(usual.percent),
            percent: formatPercent(Math.abs(usual.percent), locale),
            weekday: formatWeekday(yesterday.date, locale),
            amount: formatRm(usual.sen, locale),
          }),
          !one && rows.some((b) => b.closed) ? t("openOnly") : null,
          noBranch ? t("carSalesOut") : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;
  const detailed = rows.filter((b) => b.takings.length > 0);
  return (
    <Block title={t("title")} href="/reports#report-payments" note={formatFullDay(yesterday.date, locale)}>
      <Card className="min-w-0 gap-4 p-4">
        <div className="flex flex-col gap-1">
          <dl className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <dt className="text-sm text-muted">
              {view.isAllBranches ? t("netAll") : t("netAt", { branch: view.branches[0]?.name ?? "" })}
            </dt>
            <dd className="wg-display text-2xl font-semibold whitespace-nowrap tabular-nums sm:text-3xl">
              {formatRm(view.isAllBranches ? yesterday.netSen : (one?.netSen ?? 0), locale)}
            </dd>
          </dl>
          {usualNote && <MutedText>{usualNote}</MutedText>}
        </div>
        {one && one.takings.length === 0 && <MutedText>{one.closed ? t("closedBody") : t("nothingTaken")}</MutedText>}
        {view.isAllBranches && (
          <ul aria-label={t("byBranch")} className="flex flex-col divide-y divide-separator text-sm">
            {rows.map((b) => {
              const against = usualAt(b.branchId);
              return (
                <li key={b.branchId} className="flex items-center justify-between gap-3 py-2">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 truncate">{view.branchName(b.branchId)}</span>
                    {against && against.percent !== null && (
                      <AgainstUsual percent={against.percent} farBelow={against.farBelow} />
                    )}
                  </span>
                  {b.closed && b.takings.length === 0 ? (
                    <ClosedChip />
                  ) : (
                    <span className="shrink-0 tabular-nums">{formatRmOrDash(b.netSen, locale)}</span>
                  )}
                </li>
              );
            })}
            {noBranch && (
              <li className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 truncate">{t("noBranch")}</span>
                <span className="tabular-nums">{formatRmOrDash(yesterday.noBranch.netSen, locale)}</span>
              </li>
            )}
          </ul>
        )}
        {(detailed.length > 0 || noBranch) && (
          <Disclosure className="min-w-0 border-t border-separator pt-3">
            <Disclosure.Heading>
              <Disclosure.Trigger className="flex items-center gap-2 text-sm font-semibold">
                {t("byMethod")}
                <Disclosure.Indicator />
              </Disclosure.Trigger>
            </Disclosure.Heading>
            <Disclosure.Content>
              <Disclosure.Body className="flex flex-col gap-5 pt-3">
                {detailed.map((b) => (
                  <MethodTable key={b.branchId} name={view.branchName(b.branchId)} takings={b.takings} />
                ))}
                {noBranch && <MethodTable name={t("noBranch")} takings={yesterday.noBranch.takings} noBranch />}
              </Disclosure.Body>
            </Disclosure.Content>
          </Disclosure>
        )}
      </Card>
    </Block>
  );
}

function MethodTable({ name, takings, noBranch = false }: { name: string; takings: Takings; noBranch?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h3 className="text-sm font-semibold">{name}</h3>
      <TakingsTable label={name} takings={takings} noBranch={noBranch} />
    </div>
  );
}
