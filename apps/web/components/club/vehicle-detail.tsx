"use client";

import Link from "next/link";
import { Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Section } from "@/components/club/parts";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { GARAGE_KEY, localName, vehicleName } from "@/lib/club";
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

  let body;
  if (found.isPending) body = <PageSkeleton label={tStates("loading")} rows={3} />;
  else if (found.isError && problemInfo(found.error).slug === "not-found") body = <EmptyState title={t("notFound")} />;
  else if (found.isError) body = <ProblemState error={found.error} onRetry={() => void found.refetch()} />;
  else if (found.data.ownership === "held") body = <HeldVehicle plate={found.data.plate} />;
  else body = <OwnedVehicle vehicle={found.data} />;

  return (
    <>
      <Link href="/garage" className="self-start text-sm font-semibold underline-offset-4 hover:underline">
        ← {t("back")}
      </Link>
      {body}
    </>
  );
}

export function HeldNotice({ plate }: { plate: string | null }) {
  const t = useTranslations("club");
  return (
    <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-warning/40 bg-surface p-4">
      <Chip size="sm" variant="soft" color="warning">
        {t("garage.held")}
      </Chip>
      <p className="text-sm text-muted">{t("vehicle.heldBody", { plate: plate ?? t("garage.noPlate") })}</p>
    </div>
  );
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

function OwnedVehicle({ vehicle }: { vehicle: OwnedVehicleDetail }) {
  const t = useTranslations("club.vehicle");
  const tGarage = useTranslations("club.garage");
  const tSizes = useTranslations("club.sizes");
  const locale = useLocale();
  const care = vehicle.careReminder;

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="wg-display text-2xl font-bold break-words">{vehicleName(vehicle)}</h1>
        <p className="text-sm text-muted">
          {vehicle.plate && <span className="wg-display font-semibold text-foreground">{vehicle.plate}</span>}
          {vehicle.colour && <span> · {vehicle.colour}</span>}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Chip size="sm" variant="soft">
            {tGarage("size", { size: tSizes(vehicle.sizeClass) })}
          </Chip>
          <Link href={`/book?vehicle=${vehicle.id}`} className={buttonVariants({ variant: "primary", size: "sm" })}>
            {t("book")}
          </Link>
        </div>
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
          <div className="rounded-[var(--radius)] border border-border bg-surface p-4">
            <p className="font-semibold">{t("careDue", { date: formatDate(care.dueOn, locale) })}</p>
            {care.paused && <p className="text-sm text-muted">{t("carePaused")}</p>}
          </div>
        </Section>
      )}

      <Section title={t("jobs")}>
        {vehicle.jobs.length === 0 ? (
          <EmptyState title={t("noJobs")} body={t("noJobsBody")} />
        ) : (
          <ul className="flex flex-col gap-2">
            {vehicle.jobs.map((job) => (
              <JobRow key={job.id} job={job} />
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

function JobRow({ job }: { job: GarageJob }) {
  const tSteps = useTranslations("memberJob.step");
  const locale = useLocale();
  const services = job.services.map((s) => localName(s, locale)).join(", ");
  return (
    <li className="flex flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 font-semibold break-words">{services || job.code}</p>
        <Chip size="sm" variant="soft" color={job.step === "collected" ? "success" : "default"}>
          {tSteps(job.step)}
        </Chip>
      </div>
      <p className="text-sm text-muted">
        {formatMyt(job.start, locale, "date")} · {localName(job.branch.name, locale)}
      </p>
      <p className="font-mono text-xs text-muted">{job.code}</p>
    </li>
  );
}
