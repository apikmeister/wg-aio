"use client";

import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUpRight } from "@/components/arrow-up-right";
import { linkStyle } from "@/components/links";
import { marker } from "@/components/marker";
import { QueryState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { formatCount } from "@/lib/format";
import { STEPS } from "@/lib/jobs";
import { BranchPicker, ListHeader, ListPage, useBranchChoice } from "./parts";
import type { BranchChoice } from "./parts";
import { TodayJobs, countOf } from "./today-jobs";
import type { StepChoice, Today, TodayStep } from "./today-jobs";

const REFRESH_MS = 30_000;
const IN_THE_BAYS: readonly TodayStep[] = ["checked_in", "in_progress", "qc"];

export function TodayScreen({ branch, detailer = false }: { branch?: string | undefined; detailer?: boolean }) {
  const t = useTranslations("jobLists");
  const { query, choice } = useBranchChoice(branch);
  if (query.data && choice) return <BranchToday choice={choice} detailer={detailer} />;
  return (
    <ListPage wide>
      <ListHeader title={t("todayTitle")} />
      {query.data ? <EmptyState title={t("noBranch")} /> : <QueryState query={query} rows={3} />}
    </ListPage>
  );
}

// soft yellow chips and buttons take the normal text colour here, since yellow text is too faint on white
const READABLE = "contents [--accent-soft-foreground:var(--foreground)]";

function BranchToday({ choice, detailer }: { choice: BranchChoice; detailer: boolean }) {
  const t = useTranslations("jobLists");
  const tStates = useTranslations("states");
  const { branch } = choice;
  const [step, setStep] = useState<StepChoice>("all");
  const today = useQuery({
    queryKey: ["admin", "today", branch.id],
    queryFn: () => dataOrThrow(api.GET("/api/admin/today", { params: { query: { branchId: branch.id } } })),
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });

  // a role that never sees Jobs gets the refusal and nothing to pick
  const refused = problemInfo(today.error).slug === "forbidden";
  const open = !refused && (today.data !== undefined || today.isError);

  return (
    <div className={READABLE}>
      <ListPage wide>
        {open ? (
          <TodayHeader choice={choice} date={today.isPlaceholderData ? undefined : today.data?.date} />
        ) : (
          <ListHeader title={t("todayTitle")} />
        )}
        {open && <BranchPicker choice={choice} href={(id) => `/today?branch=${id}`} />}
        {!today.data || refused ? (
          <QueryState query={today} rows={3} />
        ) : today.isPlaceholderData ? (
          <PageSkeleton label={tStates("loading")} rows={3} />
        ) : (
          <>
            <Figures counts={today.data.counts} />
            <TodayJobs today={today.data} step={step} onStep={setStep} detailer={detailer} />
          </>
        )}
      </ListPage>
    </div>
  );
}

function TodayHeader({ choice, date }: { choice: BranchChoice; date: string | undefined }) {
  const t = useTranslations("jobLists");
  const locale = useLocale();
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <h1 className="wg-display w-full text-2xl font-bold sm:w-auto">
        {t.rich("todayAt", { ...marker, branch: branchName(choice.branch, locale) })}
      </h1>
      {date && <p className="text-muted">{formatMyt(`${date}T00:00:00+08:00`, locale, "date")}</p>}
      <Link href="/jobs" className={`${linkStyle} ml-auto inline-flex items-center gap-1`}>
        {t("allJobs")}
        <ArrowUpRight />
      </Link>
    </div>
  );
}

function Figures({ counts }: { counts: Today["counts"] }) {
  const t = useTranslations("jobLists");
  const locale = useLocale();
  const ready = countOf(counts, ["ready"]);
  const figures = [
    { label: "figureToday", value: countOf(counts, STEPS), stressed: false },
    { label: "figureInBays", value: countOf(counts, IN_THE_BAYS), stressed: false },
    { label: "figureReady", value: ready, stressed: ready > 0 },
  ] as const;
  return (
    <ul
      aria-label={t("figures")}
      className="grid grid-cols-3 divide-x divide-border overflow-hidden rounded-[var(--radius)] border border-border bg-surface"
    >
      {figures.map(({ label, value, stressed }) => (
        <li
          key={label}
          data-ready={stressed || undefined}
          className="flex min-w-0 flex-col gap-1 px-3 py-2 data-ready:bg-accent data-ready:text-accent-foreground sm:flex-row sm:items-baseline sm:gap-2.5 sm:px-5"
        >
          <span className="wg-display text-2xl leading-none font-bold tabular-nums">{formatCount(value, locale)}</span>
          {stressed ? (
            <strong className="text-xs font-semibold sm:text-sm">{t(label)}</strong>
          ) : (
            <span className="text-xs text-muted sm:text-sm">{t(label)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
