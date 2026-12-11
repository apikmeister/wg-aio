"use client";

import Link from "next/link";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useBranches } from "@/components/staff/queries";
import { ADJUSTMENTS_KEY } from "@/lib/adjustments";
import { api, dataOrThrow } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import { formatCount } from "@/lib/format";
import { jobsHref } from "@/lib/job-filter";
import { REFUNDS_KEY } from "@/lib/refunds";
import { Block } from "./dashboard/parts";

// how many wait on the signed-in role; more when the server has another page
export type Waiting = { count: number; more: boolean };

const PAGE = 100;

const waitingOf = (items: { canApprove: boolean; canReject: boolean }[], nextCursor: string | null): Waiting => ({
  count: items.filter((i) => i.canApprove || i.canReject).length,
  more: nextCursor !== null,
});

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
      return waitingOf(page.refunds, page.nextCursor);
    },
  });
  const adjustments = useQuery({
    queryKey: [...ADJUSTMENTS_KEY, "waiting"],
    enabled,
    queryFn: async () => {
      const page = await dataOrThrow(
        api.GET("/api/admin/adjustments", { params: { query: { status: "pending", limit: PAGE } } }),
      );
      return waitingOf(page.adjustments, page.nextCursor);
    },
  });
  return { refunds: refunds.data, adjustments: adjustments.data };
}

// each Branch's Jobs at QC; the server lists only the Branches this role may see
function useWaitingQc() {
  const branches = useBranches().data?.branches ?? [];
  const counts = useQueries({
    queries: branches.map((b) => ({
      queryKey: ["admin", "jobs", "waiting", b.id],
      queryFn: async (): Promise<Waiting> => {
        const page = await dataOrThrow(
          api.GET("/api/admin/jobs", { params: { query: { branchId: b.id, step: "qc", limit: PAGE } } }),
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
  const qc = useWaitingQc();
  const all: Row[] = [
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
              <span className="min-w-0 text-sm font-semibold break-words">{r.label}</span>{" "}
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
