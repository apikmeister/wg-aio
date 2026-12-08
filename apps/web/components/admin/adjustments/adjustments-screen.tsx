"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Checkbox, Chip, Input, Label, TextField } from "@heroui/react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { CardsSkeleton, EmptyState } from "@/components/states";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import type { Json } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatSignedCount } from "@/lib/format";

type Adjustment = Json<"/api/admin/adjustments", "get">["adjustments"][number];
type Decision = "approve" | "reject";
// what the confirmation needs from the decided request
type Decided = Pick<Adjustment, "status" | "points" | "customer">;

export const ADJUSTMENTS_KEY = ["admin", "adjustments"] as const;

const STATUS_COLOR = { pending: "warning", applied: "success", rejected: "danger" } as const;

export function AdjustmentsScreen() {
  const t = useTranslations("adjustments");
  const tStates = useTranslations("states");
  const locale = useLocale();
  const [done, setDone] = useState<{ title: string; text: string } | null>(null);
  const list = useInfiniteQuery({
    queryKey: ADJUSTMENTS_KEY,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      dataOrThrow(api.GET("/api/admin/adjustments", { params: { query: pageParam ? { cursor: pageParam } : {} } })),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const all = list.data?.pages.flatMap((p) => p.adjustments) ?? [];
  const pending = all.filter((a) => a.status === "pending");
  const decided = all.filter((a) => a.status !== "pending");

  const onDecided = (a: Decided) => {
    const approved = a.status === "applied";
    setDone({
      title: t(approved ? "approvedTitle" : "rejectedTitle"),
      text: t(approved ? "approvedDone" : "rejectedDone", {
        points: formatSignedCount(a.points, locale),
        name: a.customer.name ?? t("unnamed"),
      }),
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      {done && (
        <SuccessBox title={done.title}>
          <p>{done.text}</p>
        </SuccessBox>
      )}
      {!list.data ? (
        <QueryState query={list} skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-64", "h-40"]} />} />
      ) : all.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          <Panel title={t("waiting")} live={false}>
            {pending.length === 0 ? (
              <p className="text-sm text-muted">{t("nothingWaiting")}</p>
            ) : (
              pending.map((a) => <Request key={a.id} adjustment={a} onDecided={onDecided} />)
            )}
          </Panel>
          {decided.length > 0 && (
            <Panel title={t("decided")} live={false}>
              {decided.map((a) => (
                <Request key={a.id} adjustment={a} onDecided={onDecided} />
              ))}
            </Panel>
          )}
          {list.hasNextPage && (
            <Button
              variant="outline"
              className="self-center"
              isPending={list.isFetchingNextPage}
              onPress={() => void list.fetchNextPage()}
            >
              {t("older")}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function Request({ adjustment: a, onDecided }: { adjustment: Adjustment; onDecided: (a: Decided) => void }) {
  const t = useTranslations("adjustments");
  const locale = useLocale();
  return (
    <article className="flex flex-col gap-2 rounded-[var(--radius)] border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="wg-display text-lg font-bold break-words">{a.customer.name ?? t("unnamed")}</h3>
        <Chip size="sm" variant="soft" color={STATUS_COLOR[a.status]}>
          {t(`status.${a.status}`)}
        </Chip>
      </div>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="wg-display text-xl font-bold tabular-nums">
          {t("points", { points: formatSignedCount(a.points, locale) })}
        </span>
        <span className="text-sm">{t(`category.${a.category}`)}</span>
      </p>
      <p className="text-sm break-words">{a.reason}</p>
      <p className="text-xs text-muted">
        {t("askedBy", {
          name: a.requester.name,
          branch: a.branch ? branchName(a.branch, locale) : t("noBranch"),
          time: formatMyt(a.requestedAt, locale),
        })}
      </p>
      {a.decidedBy && a.decidedAt && (
        <p className="text-xs text-muted">
          {t(a.status === "rejected" ? "rejectedBy" : "approvedBy", {
            name: a.decidedBy.name,
            time: formatMyt(a.decidedAt, locale),
          })}
        </p>
      )}
      {(a.canApprove || a.canReject) && <DecideForm adjustment={a} onDecided={onDecided} />}
    </article>
  );
}

// the server says who may approve or reject; this only offers what it allows
function DecideForm({ adjustment: a, onDecided }: { adjustment: Adjustment; onDecided: (a: Decided) => void }) {
  const t = useTranslations("adjustments");
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [qualifying, setQualifying] = useState(a.qualifying);

  const decide = useMutation({
    mutationFn: (decision: Decision) =>
      dataOrThrow(
        api.POST("/api/admin/adjustments/{id}/decide", {
          params: { path: { id: a.id } },
          body: decision === "approve" ? { decision, password, qualifying } : { decision, password },
        }),
      ),
    onSuccess: (decided) => {
      setPassword("");
      onDecided(decided);
      void queryClient.invalidateQueries({ queryKey: ADJUSTMENTS_KEY });
    },
  });

  // Enter alone decides nothing; the Owner picks Approve or Reject
  const submit = (e: FormEvent) => e.preventDefault();

  return (
    <form
      aria-label={t("decideOn", { name: a.customer.name ?? t("unnamed") })}
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-3 border-t border-separator pt-3"
    >
      {a.canApprove && (
        <Checkbox isSelected={qualifying} onChange={setQualifying}>
          <Checkbox.Content>
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            <Label>{t("qualifying")}</Label>
          </Checkbox.Content>
        </Checkbox>
      )}
      <TextField value={password} onChange={setPassword} className="max-w-sm">
        <Label>{t("password")}</Label>
        <Input type="password" autoComplete="current-password" />
      </TextField>
      <ScreenProblem error={decide.error} messages="adjustments" />
      <div className="flex flex-wrap gap-2">
        {a.canApprove && (
          <Button
            variant="primary"
            isDisabled={!password || decide.isPending}
            isPending={decide.isPending && decide.variables === "approve"}
            onPress={() => decide.mutate("approve")}
          >
            {t("approve")}
          </Button>
        )}
        {a.canReject && (
          <Button
            variant="danger-soft"
            isDisabled={!password || decide.isPending}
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
