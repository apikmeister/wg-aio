"use client";

import type { ReactNode } from "react";
import { Chip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { PhotoGrid } from "@/components/jobs/photo-grid";
import { api, dataOrThrow } from "@/lib/api/browser";
import { mytDay } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { formatRm } from "@/lib/format";
import { lineName, STEP_MIN, STEPS } from "@/lib/jobs";
import type { JobPayment, JobPhoto, StaffJob, StaffJobEvent } from "@/lib/jobs";
import { useDuration } from "@/lib/labels";

export function Steps({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  const current = STEPS.indexOf(job.step as (typeof STEPS)[number]);
  const reached = (step: string) => job.steps.findLast((s) => s.step === step);
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });
  // the time alone on the day itself, with the date on any other
  const when = (at: string) =>
    formatMyt(at, locale, clock.data && mytDay(at) === mytDay(clock.data.now) ? "time" : "dateTime");
  return (
    <Panel title={t("steps")} live={false}>
      <ol aria-label={t("steps")} className="flex flex-col">
        {STEPS.map((step, i) => {
          const at = reached(step);
          const now = i === current;
          const done = current >= 0 && i < current;
          return (
            <li
              key={step}
              aria-current={now ? "step" : undefined}
              className="flex items-center justify-between gap-3 rounded-[calc(var(--radius)-0.25rem)] px-3 py-2 aria-[current=step]:bg-accent/15"
            >
              <span className="flex items-center gap-3">
                {done ? (
                  <svg
                    aria-hidden
                    viewBox="0 0 12 12"
                    className="size-3 shrink-0"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M1.75 6.25 4.5 9 10.25 3" />
                  </svg>
                ) : (
                  <span
                    aria-hidden
                    className={`size-3 shrink-0 rounded-full border-2 ${now ? "border-accent bg-accent" : "border-border"}`}
                  />
                )}
                <span className={now || done ? "font-semibold" : "text-muted"}>{tStep(step)}</span>
              </span>
              {at && (done || now) && <span className="text-sm text-muted tabular-nums">{when(at.at)}</span>}
            </li>
          );
        })}
      </ol>
      {job.step === "cancelled" && <p className="font-semibold">{t("cancelled")}</p>}
    </Panel>
  );
}

export function Extensions({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const locale = useLocale();
  const duration = useDuration();
  if (job.extensions.length === 0) return null;
  return (
    <Panel title={t("extensions")} live={false}>
      <ul className="flex flex-col gap-2 text-sm">
        {job.extensions.map((e) => (
          <li key={e.at} className="flex flex-wrap justify-between gap-x-3">
            <span>
              {t("extension", {
                who: e.by?.name ?? t("platform"),
                duration: duration(e.steps * STEP_MIN),
                time: formatMyt(e.to, locale, "time"),
              })}
            </span>
            <span className="text-muted tabular-nums">{formatMyt(e.at, locale, "time")}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const PHOTO_ORDER = ["job_before", "job_progress", "job_problem", "job_after"] as const;

export function JobPhotos({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  return (
    <>
      {PHOTO_ORDER.map((purpose) => {
        const photos = job.photos.filter((p) => p.purpose === purpose);
        return photos.length > 0 ? <PhotoBlock key={purpose} title={t(`photos.${purpose}`)} photos={photos} /> : null;
      })}
    </>
  );
}

export function PhotoBlock({ title, photos }: { title: string; photos: JobPhoto[] }) {
  const t = useTranslations("jobDetail");
  return (
    <Panel title={title} live={false}>
      <PhotoGrid photos={photos} alt={(n) => t("photoAlt", { n })} />
    </Panel>
  );
}

export function AgreedWorkVersions({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const locale = useLocale();
  return (
    <Panel title={t("agreedWork")} live={false}>
      <ul className="flex flex-col gap-4">
        {job.agreedWork.map((v) => {
          const status = v.awaitingCustomer ? "awaiting" : v.status;
          return (
            <li key={v.version} className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-col">
                  <span className="font-semibold">
                    {t("version", { version: v.version, status: t(`workStatus.${status}`) })}
                  </span>
                  {v.decidedAt && <span className="text-sm text-muted">{formatMyt(v.decidedAt, locale)}</span>}
                </span>
                {v.status === "agreed" && v.approval && (
                  <Chip size="sm" variant="soft">
                    {t(`workApproval.${v.approval}`)}
                  </Chip>
                )}
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {v.lines.map((line, i) => (
                    <tr key={i} className="border-b border-separator">
                      <td className="py-1.5 pr-3 break-words">{lineName(line, locale)}</td>
                      <td className="py-1.5 text-right whitespace-nowrap tabular-nums">
                        {formatRm(line.priceSen, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" className="pt-2 pr-3 text-left font-semibold">
                      {t("total")}
                    </th>
                    <td className="pt-2 text-right font-semibold whitespace-nowrap tabular-nums">
                      {formatRm(v.totalSen, locale)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export function Payments({
  payments,
  action,
  children,
}: {
  payments: JobPayment[];
  action?: (payment: JobPayment) => ReactNode;
  children?: ReactNode;
}) {
  const t = useTranslations("jobDetail");
  const tMethod = useTranslations("jobDetail.methods");
  const locale = useLocale();
  return (
    <Panel title={t("payments")} live={false}>
      {payments.length === 0 ? (
        <p className="text-sm text-muted">{t("noPayments")}</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {payments.map((p) => {
            const voided = p.status === "voided";
            return (
              <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="flex min-w-0 flex-col">
                  <span className={voided ? "text-muted line-through" : ""}>
                    {t(`kinds.${p.kind}`)} · {tMethod(p.method)}
                  </span>
                  <span className="text-xs text-muted">{formatMyt(p.paidAt, locale)}</span>
                  {voided && (
                    <span className="text-xs font-medium text-danger">
                      {t("voided", { reason: p.voidReason ?? "" })}
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-3">
                  <span className={`tabular-nums ${voided ? "text-muted line-through" : "font-semibold"}`}>
                    {formatRm(p.kind === "refund" ? -p.amountSen : p.amountSen, locale)}
                  </span>
                  {action?.(p)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {children}
    </Panel>
  );
}

export function Timeline({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const locale = useLocale();
  const say = useEventText(job.customer.name);
  return (
    <Panel title={t("timeline")} live={false}>
      {job.timeline.length === 0 ? (
        <p className="text-sm text-muted">{t("noTimeline")}</p>
      ) : (
        <ol aria-label={t("timeline")} className="flex flex-col gap-3 text-sm">
          {job.timeline.map((e, i) => (
            <li key={i} className="flex flex-col gap-0.5 border-l-2 border-border pl-3">
              <span className="flex flex-wrap justify-between gap-x-3">
                <span>{say(e)}</span>
                <span className="text-muted tabular-nums">{formatMyt(e.at, locale, "time")}</span>
              </span>
              {e.note && <span className="break-words text-muted">“{e.note}”</span>}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

const AGREED_ACTIONS = ["edit", "sent", "agree", "decline"];

function useEventText(customer: string) {
  const t = useTranslations("jobDetail.events");
  const tPlatform = useTranslations("jobDetail");
  const locale = useLocale();
  return (e: StaffJobEvent) => {
    const who = e.by?.name ?? tPlatform("platform");
    switch (e.kind) {
      case "step":
        return t(`step.${e.step ?? "checked_in"}`, { who });
      case "assign":
        return t("assign", { who, detailer: e.detailer?.name ?? "" });
      case "extend":
        return e.extendedTo
          ? t("extend", { who, time: formatMyt(e.extendedTo, locale, "time") })
          : t("movedAside", { who });
      case "agreed_work": {
        const version = e.agreedWork?.version ?? 1;
        const approval = e.agreedWork?.approval;
        if (approval === "in_person" || approval === "price_down") {
          return t(`agreedWork.${approval}`, { who, customer, version });
        }
        const action = AGREED_ACTIONS.includes(e.agreedWork?.action ?? "") ? e.agreedWork!.action : "other";
        return t(`agreedWork.${action}`, { who, version });
      }
      case "photo":
        return t(`photo.${e.photo ?? "job_progress"}`, { who });
      default:
        return t(e.kind, { who });
    }
  };
}
