"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Alert, Button, Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { LostLink } from "@/components/club/lost-link";
import { BottomBar, Section } from "@/components/club/parts";
import { Panel } from "@/components/jobs/panel";
import { ProblemAlert, ProblemState } from "@/components/problem-state";
import { PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { formatRm, intlLocale } from "@/lib/format";
import { approvalOf, clubJobKey, lineName, POLL_MS, trackerKey } from "@/lib/jobs";
import type { ClubAgreedWork, WorkLine } from "@/lib/jobs";

type Change = "added" | "removed" | "repriced" | "kept";
type Row = { key: string; line: WorkLine; change: Change; wasSen?: number };

const sameLine = (a: WorkLine, b: WorkLine) =>
  (a.serviceId !== null && a.serviceId === b.serviceId) ||
  (a.quotationLineId !== null && a.quotationLineId === b.quotationLineId);

// lines in the new version, marked against what was booked, then what was taken out
function changes(work: ClubAgreedWork): Row[] {
  const now = work.lines.map((line, i): Row => {
    const booked = work.bookedLines.find((b) => sameLine(b, line));
    if (!booked) return { key: `n${i}`, line, change: "added" };
    if (booked.priceSen !== line.priceSen) return { key: `n${i}`, line, change: "repriced", wasSen: booked.priceSen };
    return { key: `n${i}`, line, change: "kept" };
  });
  const gone = work.bookedLines
    .filter((b) => !work.lines.some((l) => sameLine(b, l)))
    .map((line, i) => ({ key: `r${i}`, line, change: "removed" as Change }));
  return [...now, ...gone];
}

// the heading says where the change stands, not just that there is one
const titleOf = (work: ClubAgreedWork) =>
  work.status === "agreed"
    ? "agreed"
    : work.status === "declined"
      ? "declined"
      : work.awaitingCustomer
        ? "waiting"
        : "notSent";

export function AgreedWorkApproval({ id }: { id: string }) {
  const t = useTranslations("memberJob");
  const locale = useLocale();
  const tStates = useTranslations("states");
  const queryClient = useQueryClient();
  const key = [...clubJobKey(id), "agreed-work"];
  const work = useQuery({
    queryKey: key,
    queryFn: () =>
      dataOrThrow(api.GET("/api/club/jobs/{id}/agreed-work", { params: { path: { id } } })) as Promise<ClubAgreedWork>,
    // the Branch may change it again, or hear a yes at the counter, while this is open
    refetchInterval: POLL_MS,
  });
  // the version the Customer first read; a newer one is pointed out before they decide
  const [seen, setSeen] = useState<number | null>(null);
  if (work.data && seen === null) setSeen(work.data.version);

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
      void queryClient.invalidateQueries({ queryKey: trackerKey(id) });
    },
    onError: async (error) => {
      if (problemInfo(error).slug !== "agreed-work-closed") return;
      await work.refetch();
      decide.reset();
    },
  });

  if (work.isPending) return <PageSkeleton label={tStates("loading")} rows={3} />;
  if (work.isError) {
    if (problemInfo(work.error).slug === "not-found") {
      return (
        <LostLink title={t("notFound")} body={t("notFoundBody")} to={{ href: "/garage", label: t("seeGarage") }} />
      );
    }
    return <ProblemState error={work.error} onRetry={() => void work.refetch()} />;
  }

  const data = work.data;
  const rows = changes(data);
  // only what's different is listed; the rest is one line
  const changed = rows.filter((r) => r.change !== "kept");
  const kept = rows.filter((r) => r.change === "kept").map((r) => lineName(r.line, locale));
  const asBooked = data.status === "agreed" && changed.length === 0 && data.totalSen === data.bookedTotalSen;
  const open = data.status === "proposed" && data.awaitingCustomer;
  const replaced = open && seen !== null && seen !== data.version;
  const run = (decision: "agree" | "decline") => {
    setSeen(data.version);
    decide.mutate({ version: data.version, decision });
  };

  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted">{t("job", { code: data.jobCode })}</p>
        <h1 className="wg-display text-2xl font-bold">{t(`approvalTitle.${asBooked ? "asBooked" : titleOf(data)}`)}</h1>
      </div>

      {asBooked ? (
        <Link href={`/jobs/${data.jobId}`} className={`${buttonVariants({ variant: "primary" })} self-start`}>
          {t("follow")}
        </Link>
      ) : (
        <Outcome work={data} />
      )}
      {replaced && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t("replaced")}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}

      {data.damageNotes && (
        <Section title={t(asBooked ? "foundAtCheckIn" : "why")}>
          <div className="flex flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4">
            {!asBooked && <span className="text-xs text-muted">{t("foundAtCheckIn")}</span>}
            <p className="font-medium break-words">{data.damageNotes}</p>
          </div>
        </Section>
      )}

      <Section title={t(asBooked ? "yourWork" : "whatChanged")}>
        {asBooked ? (
          <ul className="flex flex-col divide-y divide-separator rounded-[var(--radius)] border border-border bg-surface">
            {rows.map((row) => (
              <ChangeRow key={row.key} row={row} />
            ))}
          </ul>
        ) : changed.length > 0 ? (
          <ul className="flex flex-col divide-y divide-separator rounded-[var(--radius)] border border-border bg-surface">
            {changed.map((row) => (
              <ChangeRow key={row.key} row={row} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("noLineChanged")}</p>
        )}
        {!asBooked && kept.length > 0 && (
          <p className="text-sm text-muted">
            {t("unchanged", { lines: new Intl.ListFormat(intlLocale(locale)).format(kept) })}
          </p>
        )}
      </Section>

      <Section title={t("totals")}>
        <div className="flex flex-col gap-2 rounded-[var(--radius)] border border-border bg-surface p-4">
          {!asBooked && <Amount label={t("bookedTotal")} sen={data.bookedTotalSen} muted />}
          <Amount label={t(asBooked ? "bookedTotal" : "newTotal")} sen={data.totalSen} />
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
  const tApproval = useTranslations("approval");
  if (work.status === "agreed") {
    return (
      <Panel title={t("agreedTitle")} body={tApproval(approvalOf(work), { who: "you", name: "" })} tone="good">
        <Link href={`/jobs/${work.jobId}`} className={`${buttonVariants({ variant: "primary" })} self-start`}>
          {t("follow")}
        </Link>
      </Panel>
    );
  }
  if (work.status === "declined") return <Panel title={t("declinedTitle")} body={t("declinedBody")} />;
  if (!work.awaitingCustomer) return <Panel title={t("notSentTitle")} body={t("notSentBody")} />;
  return <p className="text-sm text-muted">{t("approvalLead")}</p>;
}

function ChangeRow({ row }: { row: Row }) {
  const t = useTranslations("memberJob");
  const locale = useLocale();
  const nameId = useId();
  const name = lineName(row.line, locale);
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
          <Chip size="sm" color={row.change === "removed" ? "default" : "accent"}>
            {t(row.change)}
          </Chip>
        )}
      </div>
      <span className="flex shrink-0 flex-col items-end tabular-nums">
        {row.wasSen !== undefined && (
          <s className="text-sm text-muted">
            <span className="sr-only">{t("was")} </span>
            {formatRm(row.wasSen, locale)}
          </s>
        )}
        {formatRm(row.line.priceSen, locale)}
      </span>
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
