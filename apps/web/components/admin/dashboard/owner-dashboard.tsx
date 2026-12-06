"use client";

import { useState } from "react";
import { Chip, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatShare } from "@/lib/format";
import { BaysAndJobs, Club, Customers, NoShows, PointsOwed, Showroom } from "./blocks";
import { Block, Panel, Quiet, Stat } from "./parts";
import { Revenue } from "./revenue";
import { DashboardSkeleton } from "./skeleton";
import { TakingsTable } from "./takings-table";
import type { Dashboard } from "./types";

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
  const name = (id: string) => data.branches.find((b) => b.id === id)?.name ?? "";
  // only narrows what's shown; the numbers are the backend's
  const shown = <T extends { branchId: string }>(rows: T[]) =>
    branch === ALL ? rows : rows.filter((r) => r.branchId === branch);
  const props = { data, name, shown, all: branch === ALL };
  const shownBranches = branch === ALL ? data.branches : data.branches.filter((b) => b.id === branch);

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
      <Today {...props} />
      <Yesterday {...props} />
      <Revenue data={data} shown={shownBranches} />
      <div className="grid gap-8 lg:grid-cols-2">
        <NoShows {...props} />
        <BaysAndJobs {...props} />
        <PointsOwed {...props} />
        <Club {...props} />
        <Customers {...props} />
        <Showroom {...props} />
      </div>
    </div>
  );
}

const ALL = "all";

type BlockProps = {
  data: Dashboard;
  name: (branchId: string) => string;
  shown: <T extends { branchId: string }>(rows: T[]) => T[];
  all: boolean;
};

function Today({ data, name, shown }: BlockProps) {
  const t = useTranslations("dashboard.today");
  const locale = useLocale();
  return (
    <Block title={t("title")}>
      <div className="grid gap-3 sm:grid-cols-3">
        {shown(data.today.branches).map((b) => (
          <Panel key={b.branchId} name={name(b.branchId)}>
            <dl className="flex flex-wrap gap-x-6 gap-y-3">
              <Stat label={t("bookings")} value={formatCount(b.bookings, locale)} />
              <Stat label={t("bayUse")} value={formatShare(b.bayMinutesBooked, b.bayMinutesOpen, locale)} />
            </dl>
          </Panel>
        ))}
      </div>
    </Block>
  );
}

function Yesterday({ data, name, shown, all }: BlockProps) {
  const t = useTranslations("dashboard.yesterday");
  const { yesterday } = data;
  return (
    <Block title={t("title")}>
      <div className="grid gap-3 xl:grid-cols-2">
        {shown(yesterday.branches).map((b) => (
          <Panel
            key={b.branchId}
            name={name(b.branchId)}
            aside={
              b.bayMinutesOpen === 0 ? (
                <Chip size="sm" variant="soft">
                  {t("closed")}
                </Chip>
              ) : undefined
            }
          >
            {b.takings.length > 0 ? (
              <TakingsTable label={name(b.branchId)} takings={b.takings} />
            ) : (
              <Quiet>{b.bayMinutesOpen === 0 ? t("closedBody") : t("nothingTaken")}</Quiet>
            )}
          </Panel>
        ))}
        {all && yesterday.noBranch.takings.length > 0 && (
          <Panel name={t("noBranch")}>
            <TakingsTable label={t("noBranch")} takings={yesterday.noBranch.takings} />
          </Panel>
        )}
      </div>
    </Block>
  );
}
