"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMytRange } from "@/lib/demo-time";
import { POLL_MS } from "@/lib/jobs";
import type { DetailerJob } from "@/lib/jobs";
import { StepChip } from "@/components/jobs/step-chip";
import { vehicleLine } from "./parts";

export const myJobsKey = ["admin", "my-jobs"];

export function MyJobsScreen() {
  const t = useTranslations("myJobs");
  const tStates = useTranslations("states");
  // a Job assigned while the list is open shows up on the next poll
  const jobs = useQuery({
    queryKey: myJobsKey,
    queryFn: () => dataOrThrow(api.GET("/api/admin/my-jobs")) as Promise<{ jobs: DetailerJob[] }>,
    refetchInterval: POLL_MS,
  });

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-muted">{t("lead")}</p>
      </div>
      {jobs.isPending ? (
        <PageSkeleton label={tStates("loading")} rows={3} />
      ) : jobs.isError && !jobs.data ? (
        <ProblemState error={jobs.error} onRetry={() => void jobs.refetch()} />
      ) : jobs.data.jobs.length === 0 ? (
        <EmptyState
          title={t("noneTitle")}
          body={t("noneBody")}
          action={
            // the board shows what's booked in, so what's likely coming
            <Link href="/board" className={buttonVariants({ variant: "secondary", size: "sm" })}>
              {t("seeBoard")}
            </Link>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {jobs.data.jobs.map((job) => (
            <li key={job.id}>
              <JobCard job={job} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function JobCard({ job }: { job: DetailerJob }) {
  const t = useTranslations("myJobs");
  const locale = useLocale();
  return (
    // a full page load, so the one-step view gets the camera
    <a
      href={`/my-jobs/${job.id}`}
      className="flex flex-col gap-2 rounded-[var(--radius)] border border-border bg-surface p-4 hover:border-accent focus-visible:border-accent"
    >
      <span className="flex items-center justify-between gap-2 text-sm text-muted">
        <span className="tabular-nums">
          {t("bay", { code: job.bay.code })} · {formatMytRange(job.start, job.end, locale)}
        </span>
        <StepChip step={job.stage} label={t(`step.${job.stage}`)} />
      </span>
      <span className="wg-display text-lg font-bold break-words">{vehicleLine(job.vehicle)}</span>
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        {job.vehicle.plate && <span className="wg-display font-semibold tracking-wide">{job.vehicle.plate}</span>}
        <span className="text-sm">{job.customer.firstName}</span>
      </span>
    </a>
  );
}
