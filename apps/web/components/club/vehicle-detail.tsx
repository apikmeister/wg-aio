"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { BookCareLink, HeldNotice, Section, VehicleFacts, coverLink } from "@/components/club/parts";
import { LostLink } from "@/components/club/lost-link";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { GARAGE_KEY, againHref, localName, vehicleName } from "@/lib/club";
import type { GarageJob, OwnedVehicleDetail } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatDate } from "@/lib/format";

export function VehicleDetailScreen({ id }: { id: string }) {
  const t = useTranslations("club.vehicle");
  const tStates = useTranslations("states");
  const found = useQuery({
    queryKey: [...GARAGE_KEY, id],
    queryFn: () => dataOrThrow(api.GET("/api/club/vehicles/{vehicleId}", { params: { path: { vehicleId: id } } })),
  });

  if (found.isPending) return <PageSkeleton label={tStates("loading")} rows={3} />;
  if (found.isError && problemInfo(found.error).slug === "not-found") {
    return <LostLink title={t("notFound")} body={t("notFoundBody")} to={{ href: "/garage", label: t("seeGarage") }} />;
  }
  if (found.isError) return <ProblemState error={found.error} onRetry={() => void found.refetch()} />;
  if (found.data.ownership === "held") return <HeldVehicle plate={found.data.plate} />;
  return <OwnedVehicle vehicle={found.data} />;
}

function HeldVehicle({ plate }: { plate: string | null }) {
  const t = useTranslations("club.garage");
  return (
    <>
      <h1 className="wg-display text-2xl font-bold tracking-wide break-words">{plate ?? t("noPlate")}</h1>
      <HeldNotice plate={plate} />
    </>
  );
}

const FIRST_JOBS = 3;

function OwnedVehicle({ vehicle }: { vehicle: OwnedVehicleDetail }) {
  const t = useTranslations("club.vehicle");
  const locale = useLocale();
  const care = vehicle.careReminder;
  const [all, setAll] = useState(false);
  const jobs = all ? vehicle.jobs : vehicle.jobs.slice(0, FIRST_JOBS);
  const latest = vehicle.jobs.find((j) => j.step === "collected")?.id;

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="wg-display text-2xl font-bold break-words">{vehicleName(vehicle)}</h1>
        <VehicleFacts vehicle={vehicle} />
        <Link
          href={`/book?vehicle=${vehicle.id}`}
          className={`${buttonVariants({ variant: "primary", size: "sm" })} self-start`}
        >
          {t("book")}
        </Link>
      </div>

      {vehicle.warranties.length > 0 && (
        <Section title={t("warranty")}>
          <ul className="flex flex-col gap-2">
            {vehicle.warranties.map((w) => (
              <li
                key={`${w.product}-${w.endsOn}`}
                className="flex flex-col gap-0.5 rounded-[var(--radius)] border border-border bg-surface p-4"
              >
                <p className="font-semibold">{w.product}</p>
                <p className="text-sm text-muted">
                  {t("warrantyCover", { coverage: w.coverage, date: formatDate(w.endsOn, locale) })}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {care && (
        <Section title={t("care")}>
          {care.overdue ? (
            <div className="flex flex-col items-start gap-3 rounded-[var(--radius)] border border-warning/50 bg-surface p-4">
              <p className="font-semibold">{t("overdueSince", { date: formatDate(care.dueOn, locale) })}</p>
              <BookCareLink vehicleId={vehicle.id} />
            </div>
          ) : (
            <div className="rounded-[var(--radius)] border border-border bg-surface p-4">
              <p className="font-semibold">{t("careDue", { date: formatDate(care.dueOn, locale) })}</p>
              {care.paused && <p className="text-sm text-muted">{t("carePaused")}</p>}
            </div>
          )}
        </Section>
      )}

      <Section title={t("jobs")}>
        {vehicle.jobs.length === 0 ? (
          <EmptyState title={t("noJobs")} body={t("noJobsBody")} />
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {jobs.map((job) => (
                <JobRow key={job.id} job={job} vehicleId={vehicle.id} again={job.id === latest} />
              ))}
            </ul>
            {jobs.length < vehicle.jobs.length && (
              <Button variant="secondary" className="min-h-11" onPress={() => setAll(true)}>
                {t("seeAllJobs", { count: vehicle.jobs.length })}
              </Button>
            )}
          </>
        )}
      </Section>
    </>
  );
}

function JobRow({ job, vehicleId, again }: { job: GarageJob; vehicleId: string; again: boolean }) {
  const t = useTranslations("memberJob");
  const tSteps = useTranslations("memberJob.step");
  const locale = useLocale();
  const services = job.services.map((s) => localName(s, locale)).join(", ");
  return (
    <li className="relative flex flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <Link href={`/jobs/${job.id}`} className={`min-w-0 font-semibold break-words ${coverLink}`}>
          {services || job.code}
        </Link>
        <Chip size="sm" variant="soft" color={job.step === "collected" ? "success" : "default"}>
          {tSteps(job.step)}
        </Chip>
      </div>
      <p className="text-sm text-muted">
        {formatMyt(job.start, locale, "date")} · {localName(job.branch.name, locale)}
      </p>
      <p className="font-mono text-xs text-muted">{job.code}</p>
      {again && (
        // above the card's own link, so it can be tapped
        <Link
          href={againHref({ ...job, vehicle: vehicleId, branch: job.branch.id })}
          className={`${buttonVariants({ variant: "secondary", size: "sm" })} relative z-1 mt-1 self-start`}
        >
          {t(job.quotedCode ? "askAgain" : "bookAgain")}
        </Link>
      )}
    </li>
  );
}
