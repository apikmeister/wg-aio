"use client";

import { useId } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import { formatCount, formatDate } from "@/lib/format";
import { STEPS } from "@/lib/jobs";
import { BranchPicker, JobRow, ListHeader, ListPage, jobHref, useBranchChoice } from "./parts";
import type { BranchChoice, JobListItem } from "./parts";

const REFRESH_MS = 30_000;

export function TodayScreen({ branch, detailer = false }: { branch?: string | undefined; detailer?: boolean }) {
  const t = useTranslations("jobLists");
  const { query, choice } = useBranchChoice(branch);
  if (query.data && choice) return <BranchToday choice={choice} detailer={detailer} />;
  return (
    <ListPage>
      <ListHeader title={t("todayTitle")} />
      {query.data ? <EmptyState title={t("noBranch")} /> : <QueryState query={query} rows={3} />}
    </ListPage>
  );
}

function BranchToday({ choice, detailer }: { choice: BranchChoice; detailer: boolean }) {
  const t = useTranslations("jobLists");
  const tStates = useTranslations("states");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  const { branch } = choice;
  const today = useQuery({
    queryKey: ["admin", "today", branch.id],
    queryFn: () => dataOrThrow(api.GET("/api/admin/today", { params: { query: { branchId: branch.id } } })),
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });

  // a role that never sees Jobs gets the refusal and nothing to pick
  const refused = problemInfo(today.error).slug === "forbidden";
  const open = !refused && (today.data !== undefined || today.isError);
  const name = branchName(branch, locale);
  const lead = today.data && !today.isPlaceholderData ? `${name} · ${formatDate(today.data.date, locale)}` : name;

  return (
    <ListPage>
      <ListHeader
        title={t("todayTitle")}
        lead={open ? lead : null}
        link={open ? { href: "/jobs", label: t("allJobs") } : null}
      />
      {open && <BranchPicker choice={choice} href={(id) => `/today?branch=${id}`} />}
      {!today.data || refused ? (
        <QueryState query={today} rows={3} />
      ) : today.isPlaceholderData ? (
        <PageSkeleton label={tStates("loading")} rows={3} />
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
            STEPS.map((s) => (
              <StepGroup
                key={s}
                title={tStep(s)}
                jobs={today.data.jobs.filter((j) => j.step === s)}
                detailer={detailer}
              />
            ))
          )}
        </>
      )}
    </ListPage>
  );
}

function StepGroup({ title, jobs, detailer }: { title: string; jobs: JobListItem[]; detailer: boolean }) {
  const id = useId();
  if (jobs.length === 0) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="wg-display text-lg font-semibold">
        {title}
      </h2>
      <ul aria-labelledby={id} className="flex flex-col gap-3">
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} href={jobHref(job.id, detailer)} />
        ))}
      </ul>
    </section>
  );
}
