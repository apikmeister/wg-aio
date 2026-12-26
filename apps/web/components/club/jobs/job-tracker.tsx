"use client";

import Link from "next/link";
import { Alert, Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { formatReady } from "@/components/bookings/drop-off";
import { JobBillPanel } from "@/components/club/jobs/job-bill";
import { LostLink } from "@/components/club/lost-link";
import { BranchContact, Section } from "@/components/club/parts";
import { Panel } from "@/components/jobs/panel";
import { PhotoGrid } from "@/components/jobs/photo-grid";
import { ProblemState } from "@/components/problem-state";
import { PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { mytDay } from "@/lib/board";
import { againHref, localName, vehicleName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatRm } from "@/lib/format";
import { POLL_MS, STEPS, trackerKey } from "@/lib/jobs";
import type { ClubJob, JobPhoto } from "@/lib/jobs";

export function JobTracker({ id }: { id: string }) {
  const t = useTranslations("memberJob");
  const tStates = useTranslations("states");
  // polled while the tab is visible, like every live screen, and still after a failed poll
  const job = useQuery({
    queryKey: trackerKey(id),
    queryFn: () => dataOrThrow(api.GET("/api/club/jobs/{id}", { params: { path: { id } } })),
    refetchInterval: POLL_MS,
  });

  if (job.isPending) return <PageSkeleton label={tStates("loading")} rows={4} />;
  if (job.isError && !job.data) {
    if (problemInfo(job.error).slug === "not-found") {
      return (
        <LostLink title={t("notFound")} body={t("notFoundBody")} to={{ href: "/garage", label: t("seeGarage") }} />
      );
    }
    return <ProblemState error={job.error} onRetry={() => void job.refetch()} />;
  }
  return (
    <>
      {job.isRefetchError && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t("refreshFailed")}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}
      <Tracker job={job.data} />
    </>
  );
}

function Tracker({ job }: { job: ClubJob }) {
  const t = useTranslations("memberJob");
  const locale = useLocale();
  const before = job.photos.filter((p) => p.purpose === "job_before");
  const after = job.photos.filter((p) => p.purpose === "job_after");

  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted">
          {t("job", { code: job.code })} · {localName(job.branch.name, locale)}
        </p>
        <h1 className="wg-display text-2xl font-bold break-words">{vehicleName(job.vehicle)}</h1>
        {job.vehicle.plate && <p className="wg-display font-semibold tracking-wide">{job.vehicle.plate}</p>}
      </div>

      {job.agreedWork.awaitingCustomer && (
        <section className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-accent bg-surface p-5">
          <h2 className="wg-display text-lg font-bold">{t("needsYou")}</h2>
          <p className="text-sm text-muted">{t("needsYouBody")}</p>
          <Link href={`/jobs/${job.id}/agreed-work`} className={buttonVariants({ variant: "primary" })}>
            {t("review")}
          </Link>
        </section>
      )}

      <Status job={job} />
      {job.step === "ready" && <JobBillPanel jobId={job.id} />}

      <Section title={t("steps")}>
        <Steps job={job} />
      </Section>

      {before.length > 0 && <Photos title={t("beforePhotos")} photos={before} />}
      {after.length > 0 && <Photos title={t("afterPhotos")} photos={after} />}

      {job.step !== "collected" && <BranchContact branch={job.branch} />}
    </>
  );
}

// the visit's end: what it came to, what it earned, and the same again in one tap
function Collected({ job }: { job: ClubJob }) {
  const t = useTranslations("memberJob");
  const locale = useLocale();
  const at = job.steps.findLast((s) => s.step === "collected")?.at;
  return (
    <Panel
      title={t("collectedTitle")}
      body={at ? t("collectedAt", { time: formatMyt(at, locale) }) : undefined}
      tone="good"
    >
      {job.receipt && (
        <dl className="flex flex-col gap-1 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("paid")}</dt>
            <dd className="font-semibold tabular-nums">{formatRm(job.receipt.paidSen, locale)}</dd>
          </div>
          {job.receipt.pointsEarned > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t("pointsEarned")}</dt>
              <dd className="font-semibold tabular-nums">{formatCount(job.receipt.pointsEarned, locale)}</dd>
            </div>
          )}
        </dl>
      )}
      <div className="flex flex-wrap gap-2">
        <Link
          href={againHref({ ...job, vehicle: job.vehicle.id, branch: job.branch.id })}
          className={buttonVariants({ variant: "primary", size: "sm" })}
        >
          {t(job.quotedCode ? "askAgain" : "bookAgain")}
        </Link>
        {job.receipt && job.receipt.pointsEarned > 0 && (
          <Link href="/points" className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {t("seePoints")}
          </Link>
        )}
      </div>
    </Panel>
  );
}

function Status({ job }: { job: ClubJob }) {
  const t = useTranslations("memberJob");
  const locale = useLocale();
  if (job.step === "cancelled") return <p className="font-semibold">{t("cancelled")}</p>;
  if (job.step === "collected") return <Collected job={job} />;
  const last = job.steps.at(-1)?.at ?? job.readyAround;
  if (job.step === "ready") return <p className="wg-display text-lg font-bold">{t("readyNow")}</p>;
  return (
    <div className="flex flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4">
      {job.step === "in_progress" && job.detailerName && (
        <p className="font-semibold">{t("workingOnIt", { name: job.detailerName })}</p>
      )}
      <p className="text-sm text-muted">{t("readyAround", { time: formatReady(last, job.readyAround, locale) })}</p>
    </div>
  );
}

function Steps({ job }: { job: ClubJob }) {
  const t = useTranslations("memberJob");
  const locale = useLocale();
  const reached = (step: string) => job.steps.findLast((s) => s.step === step);
  // the first step says its day, and so does each one on a new day
  const newDay = (step: string) => {
    const at = reached(step)!.at;
    const before = job.steps.filter((s) => s.at < at).at(-1);
    return !before || mytDay(before.at) !== mytDay(at);
  };
  const current = STEPS.indexOf(job.step as (typeof STEPS)[number]);

  return (
    <ol
      aria-label={t("steps")}
      className="flex flex-col gap-0 rounded-[var(--radius)] border border-border bg-surface p-2"
    >
      {STEPS.map((step, i) => {
        const at = reached(step);
        const done = current >= 0 && i < current;
        const now = i === current;
        return (
          <li
            key={step}
            aria-current={now ? "step" : undefined}
            className="flex items-center justify-between gap-3 rounded-[calc(var(--radius)-0.25rem)] px-3 py-2 aria-[current=step]:bg-accent/15"
          >
            <span className="flex items-center gap-3">
              <span
                aria-hidden
                className={`size-3 shrink-0 rounded-full border-2 ${now ? "border-accent bg-accent" : done ? "border-foreground bg-foreground" : "border-border"}`}
              />
              <span className={now || done ? "font-semibold" : "text-muted"}>{t(`step.${step}`)}</span>
            </span>
            {at && (done || now) && (
              <span className="text-right text-sm text-muted tabular-nums">
                {formatMyt(at.at, locale, newDay(step) ? "dateTime" : "time")}
              </span>
            )}
            {now && !at && <Chip size="sm">{t("now")}</Chip>}
          </li>
        );
      })}
    </ol>
  );
}

function Photos({ title, photos }: { title: string; photos: JobPhoto[] }) {
  const t = useTranslations("memberJob");
  return (
    <Section title={title}>
      <PhotoGrid photos={photos} alt={(n) => t("photoAlt", { n })} />
    </Section>
  );
}
