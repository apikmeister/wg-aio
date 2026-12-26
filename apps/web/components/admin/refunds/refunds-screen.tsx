"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Chip, Description, Input, Label, TextArea, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { CustomerHeading } from "@/components/admin/customer-facts";
import { Panel } from "@/components/jobs/panel";
import { LoadOlder, useCursorPages } from "@/components/load-older";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { CardsSkeleton, EmptyState } from "@/components/states";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import { localName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatRm } from "@/lib/format";
import { REFUNDS_KEY } from "@/lib/refunds";
import type { RefundRequest as Refund } from "@/lib/refunds";

type Decision = "approve" | "reject";

const STATUS_COLOR = { open: "warning", approved: "success", rejected: "danger" } as const;

export function RefundsScreen({ owner }: { owner: boolean }) {
  const t = useTranslations("refunds");
  const tStates = useTranslations("states");
  const { query: list, items: all } = useCursorPages(
    REFUNDS_KEY,
    (cursor) => dataOrThrow(api.GET("/api/admin/refund-requests", { params: { query: cursor ? { cursor } : {} } })),
    (page) => page.refunds,
  );
  const [done, setDone] = useState<Refund | null>(null);
  const open = all.filter((r) => r.status === "open");
  const decided = all.filter((r) => r.status !== "open");

  return (
    <div className="flex w-full max-w-3xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t(owner ? "leadOwner" : "lead")}</p>
      </div>
      {done && <Decided refund={done} />}
      {!list.data ? (
        <QueryState query={list} skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-64", "h-40"]} />} />
      ) : all.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          <Panel title={t(owner ? "waitingForYou" : "waiting")} live={false}>
            {open.length === 0 ? (
              <p className="text-sm text-muted">{t("nothingWaiting")}</p>
            ) : (
              open.map((r) => <Request key={r.id} refund={r} onDecided={setDone} />)
            )}
          </Panel>
          {decided.length > 0 && (
            <Panel title={t("decided")} live={false}>
              {decided.map((r) => (
                <Request key={r.id} refund={r} onDecided={setDone} />
              ))}
            </Panel>
          )}
          <LoadOlder query={list} label={t("older")} />
        </>
      )}
    </div>
  );
}

// what the Owner's decision did, worded from the server's reply
function Decided({ refund: r }: { refund: Refund }) {
  const t = useTranslations("refunds");
  const locale = useLocale();
  const words = { amount: formatRm(r.amountSen, locale), name: r.customer.name };
  const approved = r.status === "approved";
  return (
    <SuccessBox title={t(approved ? "approvedTitle" : "rejectedTitle")}>
      <p>{t(approved ? "approvedDone" : "rejectedDone", words)}</p>
      <Outcome refund={r} />
    </SuccessBox>
  );
}

function Outcome({ refund: r }: { refund: Refund }) {
  const t = useTranslations("refunds");
  const tMethod = useTranslations("jobDetail.methods");
  const locale = useLocale();
  const points = (n: number) => formatCount(n, locale);
  const lines = [
    ...r.refunds.map((p) => t("moneyBack", { amount: formatRm(p.amountSen, locale), method: tMethod(p.method) })),
    ...(r.pointsClawedBack > 0 ? [t("clawedBack", { points: points(r.pointsClawedBack) })] : []),
    ...(r.pointsReturned > 0 ? [t("returned", { points: points(r.pointsReturned) })] : []),
    // the Lot as it is now may be frozen again by a later request, so no number here
    ...(r.status === "rejected" && r.lot ? [t("unfrozen")] : []),
  ];
  if (lines.length === 0) return null;
  return (
    <ul aria-label={t("outcome")} className="flex flex-col gap-1 text-sm">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

function Request({ refund: r, onDecided }: { refund: Refund; onDecided: (r: Refund) => void }) {
  const t = useTranslations("refunds");
  const locale = useLocale();
  const raised = { name: r.raisedBy.name, time: formatMyt(r.raisedAt, locale) };
  return (
    <article className="flex min-w-0 flex-col gap-2 rounded-[var(--radius)] border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <CustomerHeading id={r.customer.id} name={r.customer.name} facts={r.facts} />
        <Chip size="sm" variant="soft" color={STATUS_COLOR[r.status]}>
          {t(`status.${r.status}`)}
        </Chip>
      </div>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="wg-display text-xl font-bold tabular-nums">{formatRm(r.amountSen, locale)}</span>
        <span className="text-sm">{t(r.isFull ? "full" : "partial", { paid: formatRm(r.paidSen, locale) })}</span>
      </p>
      <p className="text-sm font-medium break-words">
        {r.job ? (
          <Link href={`/jobs/${r.job.id}`} className="underline underline-offset-2">
            {t("job", { code: r.job.code })}
          </Link>
        ) : (
          r.carSale?.car
        )}
        {r.services.length > 0 && (
          <span className="font-normal"> · {r.services.map((s) => localName(s, locale)).join(", ")}</span>
        )}
      </p>
      <p className="text-sm break-words">{r.reason}</p>
      <p className="text-xs text-muted">
        {r.branch ? t("raisedBy", { ...raised, branch: branchName(r.branch, locale) }) : t("raisedBySale", raised)}
      </p>
      {r.status === "open" && r.lot && (
        <p className="text-sm font-medium">{t("frozen", { points: formatCount(r.lot.remaining, locale) })}</p>
      )}
      {r.decidedBy && r.decidedAt && (
        <p className="text-xs text-muted">
          {t(r.status === "rejected" ? "rejectedBy" : "approvedBy", {
            name: r.decidedBy.name,
            time: formatMyt(r.decidedAt, locale),
          })}
        </p>
      )}
      <Outcome refund={r} />
      {(r.canApprove || r.canReject) && <DecideForm refund={r} onDecided={onDecided} />}
    </article>
  );
}

// the server says who may approve or reject; this only offers what it allows
function DecideForm({ refund: r, onDecided }: { refund: Refund; onDecided: (r: Refund) => void }) {
  const t = useTranslations("refunds");
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [reason, setReason] = useState("");

  const decide = useMutation({
    mutationFn: (decision: Decision) => {
      const path = { params: { path: { id: r.id } } };
      return dataOrThrow(
        decision === "approve"
          ? api.POST("/api/admin/refund-requests/{id}/approve", { ...path, body: { password } })
          : api.POST("/api/admin/refund-requests/{id}/reject", { ...path, body: { password, reason: reason.trim() } }),
      );
    },
    onSuccess: (decided) => {
      setPassword("");
      setReason("");
      onDecided(decided);
      void queryClient.invalidateQueries({ queryKey: REFUNDS_KEY });
    },
  });

  // Enter alone decides nothing; the Owner picks Approve or Reject
  const submit = (e: FormEvent) => e.preventDefault();

  return (
    <form
      aria-label={t("decideOn", { name: r.customer.name })}
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-3 border-t border-separator pt-3"
    >
      <TextField value={password} onChange={setPassword} className="max-w-sm">
        <Label>{t("password")}</Label>
        <Input type="password" autoComplete="current-password" />
      </TextField>
      {r.canReject && (
        <TextField value={reason} onChange={setReason}>
          <Label>{t("rejectReason")}</Label>
          <TextArea rows={2} />
          <Description>{t("rejectHint")}</Description>
        </TextField>
      )}
      <ScreenProblem error={decide.error} messages="refunds" />
      {!password && <p className="text-sm font-medium">{t("needPassword")}</p>}
      {r.canReject && reason.trim() === "" && <p className="text-sm text-muted">{t("needReason")}</p>}
      <div className="flex flex-wrap gap-2">
        {r.canApprove && (
          <Button
            variant="primary"
            isDisabled={!password || decide.isPending}
            isPending={decide.isPending && decide.variables === "approve"}
            onPress={() => decide.mutate("approve")}
          >
            {t("approve")}
          </Button>
        )}
        {r.canReject && (
          <Button
            variant="danger-soft"
            isDisabled={!password || reason.trim() === "" || decide.isPending}
            isPending={decide.isPending && decide.variables === "reject"}
            onPress={() => decide.mutate("reject")}
          >
            {t("reject")}
          </Button>
        )}
      </div>
    </form>
  );
}
