"use client";

import { useState } from "react";
import { Chip, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatPercent } from "@/lib/format";
import { BaysAndJobs, Club, Customers, NoShows, PointsOwed, Showroom } from "./blocks";
import { Block, MutedText, Panel, Stat } from "./parts";
import { Revenue } from "./revenue";
import { DashboardSkeleton } from "./skeleton";
import { TakingsTable } from "./takings-table";
import type { Dashboard, DashboardView, ViewProps } from "./types";

export function OwnerDashboard() {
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
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span id="dashboard-branch" className="text-sm font-medium">
            {t("branch")}
          </span>
          <p className="text-xs text-muted">{t("asOf", { time: formatMyt(data.asOf, locale) })}</p>
        </div>
        <ToggleButtonGroup
          aria-labelledby="dashboard-branch"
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
          {data.branches.map((b) => (
            <ToggleButton key={b.id} id={b.id}>
              {b.name}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </div>
      <Today view={view} />
      <Yesterday view={view} />
      <Revenue view={view} />
      <div className="grid gap-8 lg:grid-cols-2">
        <NoShows view={view} />
        <BaysAndJobs view={view} />
        <PointsOwed view={view} />
        <Club view={view} />
        <Customers view={view} />
        <Showroom view={view} />
      </div>
    </div>
  );
}

const ALL = "all";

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
            <Panel key={b.branchId} name={view.branchName(b.branchId)} aside={b.closed ? <ClosedChip /> : undefined}>
              <dl className="flex flex-wrap gap-x-6 gap-y-3">
                <Stat label={t("bookings")} value={formatCount(b.bookings, locale)} />
                <Stat label={t("bayUse")} value={formatPercent(b.bayUsePercent, locale)} />
              </dl>
            </Panel>
          ))}
        </div>
      )}
    </Block>
  );
}

function Yesterday({ view }: ViewProps) {
  const t = useTranslations("dashboard.yesterday");
  const { yesterday } = view.data;
  return (
    <Block title={t("title")}>
      <div className="grid gap-3 xl:grid-cols-2">
        {view.pickBranches(yesterday.branches).map((b) => (
          <Panel key={b.branchId} name={view.branchName(b.branchId)} aside={b.closed ? <ClosedChip /> : undefined}>
            {b.takings.length > 0 ? (
              <TakingsTable label={view.branchName(b.branchId)} takings={b.takings} />
            ) : (
              <MutedText>{b.closed ? t("closedBody") : t("nothingTaken")}</MutedText>
            )}
          </Panel>
        ))}
        {view.isAllBranches && yesterday.noBranch.takings.length > 0 && (
          <Panel name={t("noBranch")}>
            <TakingsTable label={t("noBranch")} takings={yesterday.noBranch.takings} />
          </Panel>
        )}
      </div>
    </Block>
  );
}
