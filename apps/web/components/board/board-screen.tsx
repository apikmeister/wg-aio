"use client";

import { useState } from "react";
import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BayBoard, BoardSkeleton } from "@/components/board/bay-board";
import { ProblemState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName, isDay, mytDay, shiftDay } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";

const POLL_MS = 3000;

// viewer: the signed-in Staff, so a Detailer can open their own Jobs
type Asked = { branch?: string | undefined; date?: string | undefined; viewer?: string | undefined };

export function BoardScreen({ branch, date, viewer }: Asked) {
  const t = useTranslations("board");
  const branches = useQuery({
    queryKey: ["admin", "branches"],
    queryFn: () => dataOrThrow(api.GET("/api/admin/branches")),
  });
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });

  const failed = [branches, clock].filter((q) => q.isError);
  if (failed.length > 0)
    return <Failure error={failed[0]!.error} onRetry={() => failed.forEach((q) => void q.refetch())} />;
  if (!branches.data || !clock.data) return <BoardSkeleton label={t("loading")} />;

  const list = branches.data.branches;
  const chosen = list.find((b) => b.id === branch) ?? list[0];
  if (!chosen) return <EmptyState title={t("noBranch")} />;
  const today = mytDay(clock.data.now);
  return (
    <BranchDay
      branches={list}
      branch={chosen}
      today={today}
      asked={isDay(date) ? date : today}
      viewer={viewer ?? null}
    />
  );
}

type DayProps = { branches: AdminBranch[]; branch: AdminBranch; today: string; asked: string; viewer: string | null };

function BranchDay({ branches, branch, today, asked, viewer }: DayProps) {
  const t = useTranslations("board");
  const tBooking = useTranslations("staffBooking");
  const locale = useLocale();
  const router = useRouter();
  const [typedDay, setTypedDay] = useState<string | null>(null);
  const boardFor = (date: string) => ({
    queryKey: ["board", branch.id, date],
    queryFn: () => dataOrThrow(api.GET("/api/admin/board", { params: { query: { branchId: branch.id, date } } })),
    staleTime: POLL_MS,
  });
  // today's answer says whether another day may be asked for at all
  const first = useQuery(boardFor(today));
  const pickDay = first.data?.pickDay ?? false;
  const date = pickDay ? asked : today;
  const shown = useQuery({ ...boardFor(date), enabled: !!first.data, refetchInterval: POLL_MS });

  if (!first.data) {
    if (first.isError) return <Failure error={first.error} onRetry={() => void first.refetch()} />;
    return <BoardSkeleton label={t("loading")} />;
  }

  const href = (next: { branch?: string; date?: string }) => {
    const q = new URLSearchParams();
    if (branches.length > 1) q.set("branch", next.branch ?? branch.id);
    const d = next.date ?? date;
    if (d !== today) q.set("date", d);
    const s = q.toString();
    return s ? `/board?${s}` : "/board";
  };
  const link = buttonVariants({ variant: "secondary", size: "sm" });

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:items-baseline">
          <h1 className="wg-display text-2xl font-bold">{t(pickDay ? "title" : "todayTitle")}</h1>
          <p className="text-muted max-sm:order-last max-sm:w-full">
            {branchName(branch, locale)} ·{" "}
            <time dateTime={date}>{formatMyt(`${date}T12:00:00+08:00`, locale, "date")}</time>
          </p>
          {first.data.view === "full" && (
            <div className="ms-auto flex flex-wrap gap-2">
              {/* a full page load, so Check-in gets the camera */}
              <a href={`/check-in?branch=${branch.id}`} className={link}>
                {t("actions.checkIn")}
              </a>
              <Link
                href={`/bookings/new?branch=${branch.id}`}
                className={buttonVariants({ variant: "primary", size: "sm" })}
              >
                {tBooking("title")}
              </Link>
            </div>
          )}
        </div>

        {branches.length > 1 && (
          <nav aria-label={t("branches")} className="flex flex-wrap gap-2">
            {branches.map((b) => (
              <Link
                key={b.id}
                href={href({ branch: b.id })}
                aria-current={b.id === branch.id ? "page" : undefined}
                className={`${link} aria-[current=page]:bg-foreground aria-[current=page]:text-background`}
              >
                {branchName(b, locale)}
              </Link>
            ))}
          </nav>
        )}

        {pickDay && (
          <nav aria-label={t("days")} className="flex flex-wrap items-center gap-2">
            <Link href={href({ date: shiftDay(date, -1) })} className={link}>
              {t("previousDay")}
            </Link>
            {date !== today && (
              <Link href={href({ date: today })} className={link}>
                {t("today")}
              </Link>
            )}
            <Link href={href({ date: shiftDay(date, 1) })} className={link}>
              {t("nextDay")}
            </Link>
            <input
              type="date"
              aria-label={t("pickDay")}
              value={typedDay ?? date}
              onChange={(e) => {
                const day = e.target.value;
                setTypedDay(day);
                // a year being typed passes through 0002 and 0202 first
                if (isDay(day) && day > "2000" && day !== date) router.push(href({ date: day }));
              }}
              onBlur={() => setTypedDay(null)}
              className="input input--secondary w-auto tabular-nums"
            />
          </nav>
        )}
      </div>

      {shown.data ? (
        <BayBoard board={shown.data} stale={shown.isError} branchId={branch.id} viewer={viewer} />
      ) : shown.isError ? (
        <Failure error={shown.error} onRetry={() => void shown.refetch()} />
      ) : (
        <BoardSkeleton label={t("loading")} />
      )}
    </>
  );
}

function Failure({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useTranslations("board");
  if (problemInfo(error).slug === "forbidden") return <EmptyState title={t("refused")} />;
  return <ProblemState error={error} onRetry={onRetry} />;
}
