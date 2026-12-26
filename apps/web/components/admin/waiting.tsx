"use client";

import Link from "next/link";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useBranches } from "@/components/staff/queries";
import { ADJUSTMENTS_KEY } from "@/lib/adjustments";
import { api, dataOrThrow } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import { formatAge, formatCount, formatRm, formatSignedCount } from "@/lib/format";
import { jobsHref } from "@/lib/job-filter";
import { REFUNDS_KEY } from "@/lib/refunds";
import { Block } from "./dashboard/parts";

// how many wait on the signed-in role; more when the server has another page
export type Waiting = { count: number; more: boolean; detail?: Detail };
// what they add up to, and when the oldest was raised
type Detail = { sen?: number; points?: number; oldest: string };

const PAGE = 100;

type Decidable = { canApprove: boolean; canReject: boolean };

function waitingOf<T extends Decidable>(
  items: T[],
  nextCursor: string | null,
  detail: (mine: T[]) => Detail | undefined,
): Waiting {
  const mine = items.filter((i) => i.canApprove || i.canReject);
  const shown = detail(mine);
  return { count: mine.length, more: nextCursor !== null, ...(shown ? { detail: shown } : {}) };
}

const oldestOf = (times: string[]) => times.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));

export const waitingText = (w: Waiting, locale: string) => `${formatCount(w.count, locale)}${w.more ? "+" : ""}`;

// the open Refund and Adjustment Requests this role may decide, from the lists the Approvals screens use
export function useWaitingApprovals(enabled: boolean) {
  const refunds = useQuery({
    queryKey: [...REFUNDS_KEY, "waiting"],
    enabled,
    queryFn: async () => {
      const page = await dataOrThrow(
        api.GET("/api/admin/refund-requests", { params: { query: { status: "open", limit: PAGE } } }),
      );
      return waitingOf(page.refunds, page.nextCursor, (mine) =>
        mine.length === 0
          ? undefined
          : { sen: mine.reduce((n, r) => n + r.amountSen, 0), oldest: oldestOf(mine.map((r) => r.raisedAt)) },
      );
    },
  });
  const adjustments = useQuery({
    queryKey: [...ADJUSTMENTS_KEY, "waiting"],
    enabled,
    queryFn: async () => {
      const page = await dataOrThrow(
        api.GET("/api/admin/adjustments", { params: { query: { status: "pending", limit: PAGE } } }),
      );
      return waitingOf(page.adjustments, page.nextCursor, (mine) =>
        mine.length === 0
          ? undefined
          : { points: mine.reduce((n, a) => n + a.points, 0), oldest: oldestOf(mine.map((a) => a.requestedAt)) },
      );
    },
  });
  return { refunds: refunds.data, adjustments: adjustments.data };
}

// each Branch's Jobs narrowed one way; the server lists only the Branches this role may see
function useWaitingJobs(narrow: { step: "qc" } | { problem: "open" }) {
  const branches = useBranches().data?.branches ?? [];
  const counts = useQueries({
    queries: branches.map((b) => ({
      queryKey: ["admin", "jobs", "waiting", narrow, b.id],
      queryFn: async (): Promise<Waiting> => {
        const page = await dataOrThrow(
          api.GET("/api/admin/jobs", { params: { query: { branchId: b.id, ...narrow, limit: PAGE } } }),
        );
        return { count: page.jobs.length, more: page.nextCursor !== null };
      },
    })),
  });
  return branches.map((branch, i) => ({ branch, waiting: counts[i]?.data }));
}

type Row = { key: string; label: string; href: string; waiting: Waiting | undefined };

// for the Owner and Branch Managers; shows nothing until something waits
export function WaitingForYou() {
  const t = useTranslations("waiting");
  const locale = useLocale();
  const { refunds, adjustments } = useWaitingApprovals(true);
  const qc = useWaitingJobs({ step: "qc" });
  const problems = useWaitingJobs({ problem: "open" });
  const all: Row[] = [
    ...problems.map(({ branch, waiting }) => ({
      key: `problems:${branch.id}`,
      label: t("problems", { branch: branchName(branch, locale) }),
      href: jobsHref({ branch: branch.id, problem: "open" }),
      waiting,
    })),
    { key: "refunds", label: t("refunds"), href: "/refunds", waiting: refunds },
    { key: "adjustments", label: t("adjustments"), href: "/adjustments", waiting: adjustments },
    ...qc.map(({ branch, waiting }) => ({
      key: branch.id,
      label: t("qc", { branch: branchName(branch, locale) }),
      href: jobsHref({ branch: branch.id, step: "qc" }),
      waiting,
    })),
  ];
  const rows = all.filter((r): r is Row & { waiting: Waiting } => (r.waiting?.count ?? 0) > 0);

  if (rows.length === 0) return null;
  return (
    <Block title={t("title")}>
      <ul className="grid gap-3 sm:grid-cols-3">
        {rows.map((r) => (
          <li key={r.key}>
            <Link
              href={r.href}
              className="flex h-full items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-surface p-4 hover:border-accent focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-semibold break-words">{r.label}</span>
                {r.waiting.detail && <DetailLine detail={r.waiting.detail} />}
              </span>{" "}
              <span className="wg-display shrink-0 text-2xl font-semibold tabular-nums">
                {waitingText(r.waiting, locale)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Block>
  );
}

// "RM 1,200.00 · oldest 3 days", the age on the Demo Clock
function DetailLine({ detail }: { detail: Detail }) {
  const t = useTranslations("waiting");
  const locale = useLocale();
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });
  const amount =
    detail.sen !== undefined
      ? formatRm(detail.sen, locale)
      : detail.points !== undefined
        ? t("points", { points: formatSignedCount(detail.points, locale) })
        : null;
  const age = clock.data ? t("oldest", { age: formatAge(detail.oldest, clock.data.now, locale) }) : null;
  return <span className="text-xs text-muted">{[amount, age].filter(Boolean).join(" · ")}</span>;
}
