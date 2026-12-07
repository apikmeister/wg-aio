"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import { formatCount, formatDate } from "@/lib/format";
import { STEPS } from "@/lib/jobs";
import { BranchPicker, JobRow, ListHeader, ListState, TextLink, useBranchChoice } from "./parts";
import type { JobListItem } from "./parts";

const REFRESH_MS = 30_000;

export function TodayScreen() {
  const t = useTranslations("jobLists");
  const { branches, list, branch, pick } = useBranchChoice();

  if (!branches.data)
    return (
      <Frame lead={null}>
        <ListState query={branches} />
      </Frame>
    );
  if (!branch) return <EmptyState title={t("noBranch")} />;
  return <BranchToday branches={list} branch={branch} onPick={pick} />;
}

function Frame({ lead, children }: { lead: string | null; children: ReactNode }) {
  const t = useTranslations("jobLists");
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <ListHeader title={t("todayTitle")} lead={lead} link={<TextLink href="/jobs">{t("allJobs")}</TextLink>} />
      {children}
    </div>
  );
}

function BranchToday({
  branches,
  branch,
  onPick,
}: {
  branches: AdminBranch[];
  branch: AdminBranch;
  onPick: (id: string) => void;
}) {
  const t = useTranslations("jobLists");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  const today = useQuery({
    queryKey: ["admin", "today", branch.id],
    queryFn: () => dataOrThrow(api.GET("/api/admin/today", { params: { query: { branchId: branch.id } } })),
    refetchInterval: REFRESH_MS,
  });

  const lead = today.data
    ? `${branchName(branch, locale)} · ${formatDate(today.data.date, locale)}`
    : branchName(branch, locale);

  return (
    <Frame lead={lead}>
      <BranchPicker branches={branches} branch={branch} onPick={onPick} />
      {!today.data ? (
        <ListState query={today} />
      ) : (
        <>
          <ul aria-label={t("byStep")} className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {STEPS.map((s) => (
              <li key={s} className="flex flex-col gap-0.5 rounded-[var(--radius)] bg-surface p-3">
                <span className="text-xs text-muted">{tStep(s)}</span>
                <span className="wg-display text-xl font-bold tabular-nums">
                  {formatCount(today.data.counts[s] ?? 0, locale)}
                </span>
              </li>
            ))}
          </ul>
          {today.data.jobs.length === 0 ? (
            <EmptyState title={t("noneToday")} body={t("noneTodayBody")} />
          ) : (
            STEPS.map((s) => <StepGroup key={s} title={tStep(s)} jobs={today.data.jobs.filter((j) => j.step === s)} />)
          )}
        </>
      )}
    </Frame>
  );
}

function StepGroup({ title, jobs }: { title: string; jobs: JobListItem[] }) {
  const id = useId();
  if (jobs.length === 0) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="wg-display text-lg font-semibold">
        {title}
      </h2>
      <ul aria-labelledby={id} className="flex flex-col gap-3">
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} />
        ))}
      </ul>
    </section>
  );
}
