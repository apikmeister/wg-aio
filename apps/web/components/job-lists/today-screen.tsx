"use client";

import { useId, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { ArrowUpRight } from "@/components/arrow-up-right";
import { ARRIVAL_ROW, ArrivalCard, arrivalsOn, useTodayBoard } from "@/components/check-in/arrivals";
import type { Arrival } from "@/components/check-in/arrivals";
import { marker } from "@/components/marker";
import { QueryState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import { formatCount, formatFullDay } from "@/lib/format";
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

function BranchToday({ choice, detailer }: { choice: BranchChoice; detailer: boolean }) {
  const t = useTranslations("jobLists");
  const tStates = useTranslations("states");
  const locale = useLocale();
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
    <ListPage wide>
      {open ? (
        <ListHeader
          oneLine
          title={t.rich("todayAt", { ...marker, branch: branchName(branch, locale) })}
          lead={today.data && !today.isPlaceholderData ? formatFullDay(today.data.date, locale) : null}
          link={{
            href: "/jobs",
            label: (
              <>
                {t("allJobs")}
                <ArrowUpRight />
              </>
            ),
          }}
        />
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
          <StillToCome branchId={branch.id} detailer={detailer} />
          <TodayJobs today={today.data} step={step} onStep={setStep} detailer={detailer} />
        </>
      )}
    </ListPage>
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

// before the first check-in the day is still in the Bookings, so say who's coming and who's waiting
function StillToCome({ branchId, detailer }: { branchId: string; detailer: boolean }) {
  const t = useTranslations("jobLists");
  const tQueue = useTranslations("board.queue");
  const locale = useLocale();
  const id = useId();
  const board = useTodayBoard(branchId, REFRESH_MS);
  if (!board.data) return null;
  const arrivals = arrivalsOn(board.data);
  const waiting = board.data.queue.length;
  if (arrivals.length === 0 && waiting === 0) return null;
  // a camera page, so a full page load
  const checkInHref = (a: Arrival) =>
    a.vehicle.plate ? `/check-in?branch=${branchId}&plate=${encodeURIComponent(a.vehicle.plate)}` : `/bookings/${a.id}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="wg-display text-lg font-semibold">
          {t("stillToCome", { count: formatCount(arrivals.length, locale) })}
        </h2>
        {waiting > 0 && (
          <Link href="/board" className="text-sm font-medium underline underline-offset-4">
            {t("inQueue", { count: formatCount(waiting, locale), queue: tQueue("title") })}
          </Link>
        )}
      </div>
      {arrivals.length > 0 && (
        <ul aria-labelledby={id} className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {arrivals.map((a) => (
            <li key={a.id} className="flex">
              {detailer ? (
                <div className={ARRIVAL_ROW}>
                  <ArrivalCard arrival={a} />
                </div>
              ) : (
                <a href={checkInHref(a)} className={ARRIVAL_ROW}>
                  <ArrivalCard arrival={a} />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
