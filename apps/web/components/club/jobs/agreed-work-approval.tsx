"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Alert, Button, Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { BottomBar, Section } from "@/components/club/parts";
import { ProblemAlert, ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatRm } from "@/lib/format";
import type { ClubAgreedWork, WorkLine } from "@/lib/jobs";

type Change = "added" | "removed" | "kept";
type Row = { key: string; line: WorkLine; change: Change };

const sameLine = (a: WorkLine, b: WorkLine) =>
  (a.serviceId !== null && a.serviceId === b.serviceId) ||
  (a.quotationLineId !== null && a.quotationLineId === b.quotationLineId);

// lines in the new version, marked against what was booked, then what was taken out
function changes(work: ClubAgreedWork): Row[] {
  const now = work.lines.map((line, i) => ({
    key: `n${i}`,
    line,
    change: (work.bookedLines.some((b) => sameLine(b, line)) ? "kept" : "added") as Change,
  }));
  const gone = work.bookedLines
    .filter((b) => !work.lines.some((l) => sameLine(b, l)))
    .map((line, i) => ({ key: `r${i}`, line, change: "removed" as Change }));
  return [...now, ...gone];
}

export function AgreedWorkApproval({ id }: { id: string }) {
  const t = useTranslations("memberJob");
  const tStates = useTranslations("states");
  const queryClient = useQueryClient();
  const key = ["club", "job", id, "agreed-work"];
  const work = useQuery({
    queryKey: key,
    queryFn: () =>
      dataOrThrow(api.GET("/api/club/jobs/{id}/agreed-work", { params: { path: { id } } })) as Promise<ClubAgreedWork>,
  });
  // the version on screen when the Branch replaced it
  const [replaced, setReplaced] = useState<number | null>(null);

  const decide = useMutation({
    mutationFn: ({ version, decision }: { version: number; decision: "agree" | "decline" }) =>
      dataOrThrow(
        api.POST("/api/club/jobs/{id}/agreed-work/{version}/decide", {
          params: { path: { id, version } },
          body: { decision },
        }),
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      void queryClient.invalidateQueries({ queryKey: ["club", "job", id, "tracker"] });
    },
    onError: async (error, { version }) => {
      if (problemInfo(error).slug !== "agreed-work-closed") return;
      const { data } = await work.refetch();
      if (data && data.version !== version) {
        setReplaced(version);
        decide.reset();
      }
    },
  });

  if (work.isPending) return <PageSkeleton label={tStates("loading")} rows={3} />;
  if (work.isError) {
    if (problemInfo(work.error).slug === "not-found") return <EmptyState title={t("notFound")} />;
    return <ProblemState error={work.error} onRetry={() => void work.refetch()} />;
  }

  const data = work.data;
  const open = data.status === "proposed" && data.awaitingCustomer;
  const run = (decision: "agree" | "decline") => {
    setReplaced(null);
    decide.mutate({ version: data.version, decision });
  };

  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted">{t("job", { code: data.jobCode })}</p>
        <h1 className="wg-display text-2xl font-bold">{t("approvalTitle")}</h1>
      </div>

      <Outcome work={data} />
      {replaced !== null && replaced !== data.version && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t("replaced")}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}

      {data.damageNotes && (
        <Section title={t("why")}>
          <div className="flex flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4">
            <span className="text-xs text-muted">{t("foundAtCheckIn")}</span>
            <p className="font-medium break-words">{data.damageNotes}</p>
          </div>
        </Section>
      )}

      <Section title={t("whatChanged")}>
        <ul className="flex flex-col divide-y divide-separator rounded-[var(--radius)] border border-border bg-surface">
          {changes(data).map((row) => (
            <ChangeRow key={row.key} row={row} />
          ))}
        </ul>
      </Section>

      <Section title={t("totals")}>
        <div className="flex flex-col gap-2 rounded-[var(--radius)] border border-border bg-surface p-4">
          <Amount label={t("bookedTotal")} sen={data.bookedTotalSen} muted />
          <Amount label={t("newTotal")} sen={data.totalSen} />
          <p className="text-xs text-muted">{t("beforeTier")}</p>
        </div>
      </Section>

      {open && (
        <BottomBar>
          {decide.isError && <ProblemAlert problem={problemInfo(decide.error)} />}
          <Button
            variant="primary"
            size="lg"
            fullWidth
            isPending={decide.isPending && decide.variables?.decision === "agree"}
            isDisabled={decide.isPending}
            onPress={() => run("agree")}
          >
            {t("agree")}
          </Button>
          <Button
            variant="secondary"
            fullWidth
            isPending={decide.isPending && decide.variables?.decision === "decline"}
            isDisabled={decide.isPending}
            onPress={() => run("decline")}
          >
            {t("decline")}
          </Button>
        </BottomBar>
      )}
    </>
  );
}

function Outcome({ work }: { work: ClubAgreedWork }) {
  const t = useTranslations("memberJob");
  if (work.status === "agreed") {
    const how =
      work.approval === "in_person"
        ? t("agreedInPerson")
        : work.approval === "price_down"
          ? t("agreedPriceDown")
          : t("agreedInApp");
    return (
      <Panel title={t("agreedTitle")} body={how} tone="good">
        <Link href={`/jobs/${work.jobId}`} className={buttonVariants({ variant: "primary" })}>
          {t("follow")}
        </Link>
      </Panel>
    );
  }
  if (work.status === "declined") return <Panel title={t("declinedTitle")} body={t("declinedBody")} />;
  if (!work.awaitingCustomer) return <Panel title={t("notSentTitle")} body={t("notSentBody")} />;
  return <p className="text-sm text-muted">{t("approvalLead")}</p>;
}

function Panel({
  title,
  body,
  tone = "plain",
  children,
}: {
  title: string;
  body: string;
  tone?: "good" | "plain";
  children?: ReactNode;
}) {
  return (
    <section
      aria-live="polite"
      className={`flex flex-col items-start gap-2 rounded-[var(--radius)] border bg-surface p-5 ${tone === "good" ? "border-accent" : "border-border"}`}
    >
      <h2 className="wg-display text-lg font-bold">{title}</h2>
      <p className="text-sm text-muted">{body}</p>
      {children}
    </section>
  );
}

function ChangeRow({ row }: { row: Row }) {
  const t = useTranslations("memberJob");
  const locale = useLocale();
  const nameId = useId();
  const name = row.line.name ? localName(row.line.name, locale) : (row.line.customDescription ?? "");
  return (
    <li aria-labelledby={nameId} className="flex items-center justify-between gap-3 p-3">
      <div className="flex min-w-0 flex-col items-start gap-1">
        <span
          id={nameId}
          className={`break-words ${row.change === "removed" ? "text-muted line-through" : "font-medium"}`}
        >
          {name}
        </span>
        {row.change !== "kept" && (
          <Chip size="sm" color={row.change === "added" ? "accent" : "default"}>
            {t(row.change)}
          </Chip>
        )}
      </div>
      <span className="shrink-0 tabular-nums">{formatRm(row.line.priceSen, locale)}</span>
    </li>
  );
}

function Amount({ label, sen, muted = false }: { label: string; sen: number; muted?: boolean }) {
  const locale = useLocale();
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className={muted ? "text-sm text-muted" : "font-semibold"}>{label}</span>
      <span className={`tabular-nums ${muted ? "text-muted" : "wg-display text-2xl font-bold"}`}>
        {formatRm(sen, locale)}
      </span>
    </div>
  );
}
