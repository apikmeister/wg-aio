"use client";

import { useState } from "react";
import { Chip, Skeleton, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Block, Stat } from "@/components/admin/dashboard/parts";
import { ProblemState, QueryState } from "@/components/problem-state";
import { useBranches } from "@/components/staff/queries";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import type { Json } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatDay, formatRm, formatRmOrDash } from "@/lib/format";
import { FiguresTable } from "./parts";

type Takings = Json<"/api/admin/reports/takings", "get">;
type Payment = Takings["payments"][number];
type Sums = Takings["totals"];

function TakingsSkeleton() {
  const t = useTranslations("takings");
  const bar = "rounded-[var(--radius)]";
  return (
    <div role="status" aria-label={t("loading")} className="flex flex-col gap-4">
      <Skeleton className={`h-20 w-full sm:w-64 ${bar}`} />
      <Skeleton className={`h-64 ${bar}`} />
      <Skeleton className={`h-40 ${bar}`} />
    </div>
  );
}

export function TakingsScreen({ branch }: { branch?: string | undefined }) {
  const t = useTranslations("takings");
  const branches = useBranches();
  const list = branches.data?.branches ?? [];
  return (
    <div className="flex flex-col gap-6">
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {!branches.data ? (
        <QueryState query={branches} skeleton={<TakingsSkeleton />} />
      ) : list.length === 0 ? (
        <EmptyState title={t("noBranch")} />
      ) : (
        <BranchTakings branches={list} asked={branch} />
      )}
    </div>
  );
}

function BranchTakings({ branches, asked }: { branches: AdminBranch[]; asked: string | undefined }) {
  const t = useTranslations("takings");
  const locale = useLocale();
  // Branch staff only ever get their own from the server, so there's nothing to pick
  const [branchId, setBranchId] = useState(() => (branches.find((b) => b.id === asked) ?? branches[0]!).id);
  // no date, so the server answers for today on its own clock
  const takings = useQuery({
    queryKey: ["admin", "reports", "takings", branchId],
    queryFn: () => dataOrThrow(api.GET("/api/admin/reports/takings", { params: { query: { branchId } } })),
    refetchInterval: 60_000,
  });
  const refused = problemInfo(takings.error).slug === "forbidden";

  return (
    <>
      {branches.length > 1 && !refused && (
        <div className="flex flex-col gap-1.5">
          <span id="takings-branch" className="text-sm font-medium">
            {t("branch")}
          </span>
          <ToggleButtonGroup
            aria-labelledby="takings-branch"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[branchId]}
            onSelectionChange={(keys) => {
              const [picked] = keys;
              if (picked !== undefined) setBranchId(String(picked));
            }}
            className="flex-wrap"
          >
            {branches.map((b) => (
              <ToggleButton key={b.id} id={b.id}>
                {branchName(b, locale)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </div>
      )}
      {takings.isPending ? (
        <TakingsSkeleton />
      ) : takings.isError ? (
        refused ? (
          <EmptyState title={t("refused")} />
        ) : (
          <ProblemState error={takings.error} onRetry={() => void takings.refetch()} />
        )
      ) : (
        <Day takings={takings.data} />
      )}
    </>
  );
}

function Day({ takings }: { takings: Takings }) {
  const t = useTranslations("takings");
  const tMethod = useTranslations("dashboard.methods");
  const locale = useLocale();
  const { totals } = takings;
  const figures = (s: Sums) => [
    formatRmOrDash(s.paidSen, locale),
    formatRmOrDash(s.refundedSen, locale),
    formatRmOrDash(s.voidedSen, locale),
    formatRmOrDash(s.netSen, locale),
  ];
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex flex-col gap-1">
          <p className="font-semibold">
            {branchName(takings.branch, locale)} · {formatDay(takings.date, locale)}
          </p>
          <p className="text-xs text-muted">{t("asOf", { time: formatMyt(takings.asOf, locale) })}</p>
        </div>
        <dl role="group" aria-label={t("netToday")}>
          <Stat label={t("netToday")} value={formatRm(totals.netSen, locale)} />
        </dl>
      </div>
      {takings.payments.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          <FiguresTable
            label={t("byMethod")}
            head={[t("method"), t("taken"), t("refunded"), t("voided"), t("net")]}
            rows={takings.lines.map((l) => ({
              key: `${l.channel}-${l.method}`,
              cells: [
                t("channelMethod", { channel: t(`channels.${l.channel}`), method: tMethod(l.method) }),
                ...figures(l),
              ],
            }))}
            total={[t("total"), ...figures(totals)]}
            minWidth="min-w-[32rem]"
          />
          <Block title={t("payments")}>
            <ul aria-label={t("payments")} className="flex flex-col gap-2">
              {takings.payments.map((p) => (
                <PaymentRow key={p.id} payment={p} />
              ))}
            </ul>
          </Block>
        </>
      )}
    </div>
  );
}

function PaymentRow({ payment: p }: { payment: Payment }) {
  const t = useTranslations("takings");
  const tMethod = useTranslations("dashboard.methods");
  const locale = useLocale();
  const voided = p.status === "voided";
  const codes = [p.jobCode, p.bookingCode].filter(Boolean).join(" · ");
  return (
    <li className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-border bg-surface p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{t(`kinds.${p.kind}`)}</span>
            {voided && (
              <Chip size="sm" variant="soft" color="danger">
                {t("voidedChip")}
              </Chip>
            )}
          </span>
          <span>{t("channelMethod", { channel: t(`channels.${p.channel}`), method: tMethod(p.method) })}</span>
        </div>
        <div className="flex shrink-0 flex-col text-end tabular-nums">
          <span className={`font-semibold ${voided ? "text-muted line-through" : ""}`}>
            {formatRm(p.amountSen, locale)}
          </span>
          <span className="text-xs text-muted">{formatMyt(p.paidAt, locale, "time")}</span>
        </div>
      </div>
      {codes && <span className="font-mono text-xs text-muted">{codes}</span>}
      {p.voidReason && <span className="break-words">{t("voidReason", { reason: p.voidReason })}</span>}
      {p.replacedByPaymentId && <span className="text-muted">{t("replacedBy")}</span>}
      {p.replacesPaymentId && <span className="text-muted">{t("replaces")}</span>}
      {p.refundsPaymentId && <span className="text-muted">{t("refunds")}</span>}
      <span className="text-xs text-muted tabular-nums">{t("adds", { amount: formatRm(p.netSen, locale) })}</span>
    </li>
  );
}
