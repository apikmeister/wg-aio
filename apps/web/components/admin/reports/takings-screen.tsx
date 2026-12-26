"use client";

import { useState } from "react";
import { Chip, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ALL_BRANCHES, BranchPicker } from "@/components/admin/branch-picker";
import { Block, Stat } from "@/components/admin/dashboard/parts";
import { QueryState } from "@/components/problem-state";
import { useBranches } from "@/components/staff/queries";
import { CardsSkeleton, EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName, mytDay, shiftDay } from "@/lib/board";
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
  return <CardsSkeleton label={t("loading")} heights={["h-24", "h-64", "h-40"]} />;
}

export function TakingsScreen({ branch, canPickDay = false }: { branch?: string | undefined; canPickDay?: boolean }) {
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
        <BranchTakings branches={list} asked={branch} canPickDay={canPickDay} />
      )}
    </div>
  );
}

function BranchTakings({
  branches,
  asked,
  canPickDay,
}: {
  branches: AdminBranch[];
  asked: string | undefined;
  canPickDay: boolean;
}) {
  const t = useTranslations("takings");
  const locale = useLocale();
  // Branch staff only ever get their own from the server, so there's nothing to pick
  const [branchId, setBranchId] = useState(() => (branches.find((b) => b.id === asked) ?? branches[0]!).id);
  const [day, setDay] = useState<"today" | "yesterday">("today");
  const clock = useQuery({
    queryKey: ["clock"],
    queryFn: () => dataOrThrow(api.GET("/api/public/clock")),
    enabled: canPickDay,
  });
  const yesterday = clock.data ? shiftDay(mytDay(clock.data.now), -1) : undefined;
  const date = day === "yesterday" ? yesterday : undefined;
  // no date means today on the server's own clock
  const isAll = branchId === ALL_BRANCHES;
  const takings = useQuery({
    queryKey: ["admin", "reports", "takings", branchId, date ?? "today"],
    enabled: !isAll,
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/admin/reports/takings", { params: { query: { branchId, ...(date ? { date } : {}) } } }),
      ),
    refetchInterval: date ? false : 60_000,
  });
  const refused = problemInfo(takings.error).slug === "forbidden";

  return (
    <>
      {branches.length > 1 && !refused && (
        <BranchPicker
          label={t("branch")}
          value={branchId}
          onChange={setBranchId}
          branches={branches.map((b) => ({ id: b.id, name: branchName(b, locale) }))}
          allLabel={t("allBranches")}
        />
      )}
      {canPickDay && yesterday && !refused && (
        <ToggleButtonGroup
          aria-label={t("day")}
          size="sm"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[day]}
          onSelectionChange={(keys) => {
            const [next] = keys;
            if (next === "today" || next === "yesterday") setDay(next);
          }}
          className="self-start"
        >
          <ToggleButton id="today">{t("today")}</ToggleButton>
          <ToggleButton id="yesterday">{t("yesterday")}</ToggleButton>
        </ToggleButtonGroup>
      )}
      {isAll ? (
        <AllBranchesDay branches={branches} date={date} isToday={!date} onPick={setBranchId} />
      ) : takings.data ? (
        <Day takings={takings.data} isToday={!date} />
      ) : (
        <QueryState query={takings} skeleton={<TakingsSkeleton />} />
      )}
    </>
  );
}

function Day({ takings, isToday }: { takings: Takings; isToday: boolean }) {
  const t = useTranslations("takings");
  const tMethod = useTranslations("dashboard.methods");
  const locale = useLocale();
  const { totals } = takings;
  const byId = new Map(takings.payments.map((p) => [p.id, p]));
  const columns = useColumns(takings.lines);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex flex-col gap-1">
          <p className="font-semibold">
            {branchName(takings.branch, locale)} · {formatDay(takings.date, locale)}
          </p>
          {isToday && <p className="text-xs text-muted">{t("asOf", { time: formatMyt(takings.asOf, locale) })}</p>}
        </div>
        <dl role="group" aria-label={t(isToday ? "netToday" : "netYesterday")}>
          <Stat label={t(isToday ? "netToday" : "netYesterday")} value={formatRm(totals.netSen, locale)} />
        </dl>
      </div>
      {takings.payments.length === 0 ? (
        isToday ? (
          <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
        ) : (
          <EmptyState title={t("emptyDay")} />
        )
      ) : (
        <>
          <FiguresTable
            label={t("byMethod")}
            head={[t("method"), ...columns.head]}
            rows={takings.lines.map((l) => ({
              key: `${l.channel}-${l.method}`,
              cells: [
                t("channelMethod", { channel: t(`channels.${l.channel}`), method: tMethod(l.method) }),
                ...columns.figures(l),
              ],
            }))}
            total={[t("total"), ...columns.figures(totals)]}
            minWidth="sm:min-w-[32rem]"
            lead
          />
          <Block title={t("payments")}>
            <ul aria-label={t("payments")} className="flex flex-col gap-2">
              {takings.payments.map((p) => (
                <PaymentRow key={p.id} payment={p} find={(id) => byId.get(id)} />
              ))}
            </ul>
          </Block>
        </>
      )}
    </div>
  );
}

// Net always; the rest only when some row has any, as on the Dashboard and in Reports
function useColumns(rows: Sums[]) {
  const t = useTranslations("takings");
  const locale = useLocale();
  const any = (pick: (s: Sums) => number) => rows.some((r) => pick(r) !== 0);
  const shown: { label: string; figure: (s: Sums) => string }[] = [
    { label: t("net"), figure: (s) => formatRmOrDash(s.netSen, locale) },
    ...(any((s) => s.refundedSen)
      ? [
          { label: t("taken"), figure: (s: Sums) => formatRmOrDash(s.paidSen, locale) },
          { label: t("refunded"), figure: (s: Sums) => formatRmOrDash(s.refundedSen, locale) },
        ]
      : []),
    ...(any((s) => s.voidedSen)
      ? [{ label: t("voided"), figure: (s: Sums) => formatRmOrDash(s.voidedSen, locale) }]
      : []),
  ];
  return { head: shown.map((c) => c.label), figures: (s: Sums) => shown.map((c) => c.figure(s)) };
}

// every Branch's day side by side, each a way into its own takings
function AllBranchesDay({
  branches,
  date,
  isToday,
  onPick,
}: {
  branches: AdminBranch[];
  date: string | undefined;
  isToday: boolean;
  onPick: (id: string) => void;
}) {
  const t = useTranslations("takings");
  const locale = useLocale();
  const days = useQueries({
    queries: branches.map((b) => ({
      queryKey: ["admin", "reports", "takings", b.id, date ?? "today"],
      queryFn: () =>
        dataOrThrow(
          api.GET("/api/admin/reports/takings", { params: { query: { branchId: b.id, ...(date ? { date } : {}) } } }),
        ),
      refetchInterval: date ? (false as const) : 60_000,
    })),
  });
  const failed = days.find((d) => d.isError);
  if (failed) return <QueryState query={failed} skeleton={<TakingsSkeleton />} />;
  const loaded = days.map((d) => d.data).filter((d): d is Takings => d !== undefined);
  if (loaded.length < branches.length) return <TakingsSkeleton />;
  const sum = (pick: (s: Sums) => number) => loaded.reduce((n, d) => n + pick(d.totals), 0);
  const totals: Sums = {
    paidSen: sum((s) => s.paidSen),
    refundedSen: sum((s) => s.refundedSen),
    voidedSen: sum((s) => s.voidedSen),
    netSen: sum((s) => s.netSen),
  };
  return (
    <AllBranchesTable
      days={loaded}
      totals={totals}
      isToday={isToday}
      onPick={onPick}
      title={t(isToday ? "netToday" : "netYesterday")}
      date={loaded[0]!.date}
      asOf={loaded[0]!.asOf}
      locale={locale}
    />
  );
}

function AllBranchesTable({
  days,
  totals,
  isToday,
  onPick,
  title,
  date,
  asOf,
  locale,
}: {
  days: Takings[];
  totals: Sums;
  isToday: boolean;
  onPick: (id: string) => void;
  title: string;
  date: string;
  asOf: string;
  locale: string;
}) {
  const t = useTranslations("takings");
  const columns = useColumns(days.map((d) => d.totals));
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex flex-col gap-1">
          <p className="font-semibold">
            {t("allBranches")} · {formatDay(date, locale)}
          </p>
          {isToday && <p className="text-xs text-muted">{t("asOf", { time: formatMyt(asOf, locale) })}</p>}
        </div>
        <dl role="group" aria-label={title}>
          <Stat label={title} value={formatRm(totals.netSen, locale)} />
        </dl>
      </div>
      <FiguresTable
        label={t("byBranch")}
        head={[t("branch"), ...columns.head]}
        rows={days.map((d) => ({
          key: d.branch.id,
          cells: [
            <button
              key="pick"
              type="button"
              className="font-medium underline underline-offset-4"
              onClick={() => onPick(d.branch.id)}
            >
              {branchName(d.branch, locale)}
            </button>,
            ...columns.figures(d.totals),
          ],
        }))}
        total={[t("total"), ...columns.figures(totals)]}
        lead
      />
    </div>
  );
}

// the payment a void, replacement or refund points at, from the same day's list
function useLinkText(find: (id: string) => Payment | undefined) {
  const t = useTranslations("takings.links");
  const tMethod = useTranslations("dashboard.methods");
  const locale = useLocale();
  return (key: "replacedBy" | "replaces" | "refunds", id: string) => {
    const linked = find(id);
    if (!linked) return t(`${key}Elsewhere`);
    return t(key, {
      method: tMethod(linked.method),
      amount: formatRm(linked.amountSen, locale),
      time: formatMyt(linked.paidAt, locale, "time"),
    });
  };
}

function PaymentRow({ payment: p, find }: { payment: Payment; find: (id: string) => Payment | undefined }) {
  const t = useTranslations("takings");
  const tMethod = useTranslations("dashboard.methods");
  const locale = useLocale();
  const linkText = useLinkText(find);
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
      {p.replacedByPaymentId && <span className="text-muted">{linkText("replacedBy", p.replacedByPaymentId)}</span>}
      {p.replacesPaymentId && <span className="text-muted">{linkText("replaces", p.replacesPaymentId)}</span>}
      {p.refundsPaymentId && <span className="text-muted">{linkText("refunds", p.refundsPaymentId)}</span>}
      <span className="text-xs text-muted tabular-nums">{t("adds", { amount: formatRm(p.netSen, locale) })}</span>
    </li>
  );
}
