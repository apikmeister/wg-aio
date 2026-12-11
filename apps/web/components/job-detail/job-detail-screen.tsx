"use client";

import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { BackLink } from "@/components/back-link";
import { Fact, Facts } from "@/components/facts";
import { StepChip } from "@/components/jobs/step-chip";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { localName, vehicleName } from "@/lib/club";
import { formatMytRange } from "@/lib/demo-time";
import { formatCount } from "@/lib/format";
import { lastJobsList } from "@/lib/job-filter";
import { POLL_MS, staffJobKey } from "@/lib/jobs";
import type { StaffJob } from "@/lib/jobs";
import { JobActions, JobRefund } from "./actions";
import { AgreedWorkVersions, Extensions, JobPhotos, Payments, Steps, Timeline } from "./history";

const noSubscription = () => () => {};

// polled while the work goes on
export function useStaffJob(id: string) {
  return useQuery({
    queryKey: staffJobKey(id),
    queryFn: () => dataOrThrow(api.GET("/api/admin/jobs/{id}", { params: { path: { id } } })) as Promise<StaffJob>,
    refetchInterval: (query) =>
      query.state.data?.step === "collected" || query.state.data?.step === "cancelled" ? false : POLL_MS,
  });
}

export function JobDetailScreen({ id, canCheckIn = false }: { id: string; canCheckIn?: boolean }) {
  const t = useTranslations("jobDetail");
  const job = useStaffJob(id);
  const allJobs = useSyncExternalStore(noSubscription, lastJobsList, () => "/jobs");

  if (!job.data) {
    if (problemInfo(job.error).slug === "not-found") return <EmptyState title={t("notFound")} />;
    return <QueryState query={job} rows={5} />;
  }
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <BackLink href={allJobs}>{t("backToJobs")}</BackLink>
      <Header job={job.data} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <JobActions job={job.data} canCheckIn={canCheckIn} />
          <JobRefund job={job.data} />
          <JobPhotos job={job.data} />
          <AgreedWorkVersions job={job.data} />
          <Payments payments={job.data.payments} />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Steps job={job.data} />
          <Extensions job={job.data} />
          <Timeline job={job.data} />
        </div>
      </div>
    </div>
  );
}

function Header({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-sm text-muted">
            {t("subtitle", { code: job.code, branch: localName(job.branch.name, locale), bay: job.bay.code })}
          </p>
          <h1 className="wg-display text-2xl font-bold break-words">{vehicleName(job.vehicle)}</h1>
        </div>
        <StepChip step={job.step} label={tStep(job.step)} />
      </div>
      <Facts>
        <Fact label={t("customer")}>{job.customer.name}</Fact>
        <Fact label={t("plate")}>{job.vehicle.plate ?? "—"}</Fact>
        <Fact label={t("detailer")}>{job.detailer?.name ?? t("noDetailer")}</Fact>
        <Fact label={t("bayTime")}>{formatMytRange(job.start, job.end, locale)}</Fact>
        <Fact label={t("mileage")}>{formatCount(job.mileageKm, locale)}</Fact>
        <Fact label={t("booking")}>{job.bookingCode ?? "—"}</Fact>
      </Facts>
      {job.damageNotes && (
        <p className="text-sm">
          <span className="text-muted">{t("damageNotes")}: </span>
          {job.damageNotes}
        </p>
      )}
    </section>
  );
}
