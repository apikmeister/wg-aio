"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Button, CloseButton, Description, FieldError, Input, Label, Skeleton, TextField } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { TimeGrid } from "@/components/club/booking/pickers";
import { ProblemAlert, isRetryable } from "@/components/problem-state";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { shiftDay } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { formatDay, formatRm } from "@/lib/format";
import { inboxKey } from "@/lib/quotes";
import type { InboxRequest } from "@/lib/quotes";

type Summary = NonNullable<InboxRequest["quotation"]>;
type Line = { key: number; description: string; price: string };

// ringgit as typed, to whole sen; the server checks the range and adds up the total
const toSen = (price: string) => (/^\d{1,7}(\.\d{1,2})?$/.test(price.trim()) ? Math.round(Number(price) * 100) : null);

function useQuotationProblem() {
  const t = useTranslations("quotations.problems");
  return (error: unknown) => {
    const problem = problemInfo(error);
    const text = t.has(problem.slug as "not-found") ? t(problem.slug as "not-found") : undefined;
    return { problem, text };
  };
}

function FormProblem({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { problem, text } = useQuotationProblem()(error);
  return <ProblemAlert problem={problem} text={text} onRetry={onRetry && isRetryable(problem) ? onRetry : undefined} />;
}

function Panel({ label, children, onSubmit }: { label: string; children: ReactNode; onSubmit: () => void }) {
  return (
    <form
      aria-label={label}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-background p-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <h3 className="font-semibold">{label}</h3>
      {children}
    </form>
  );
}

type Done = (message: string) => void;

export function QuotationForm({
  request,
  name,
  revising,
  onCancel,
  onDone,
}: {
  request: InboxRequest;
  name: string;
  revising?: Summary;
  onCancel: () => void;
  onDone: Done;
}) {
  const t = useTranslations("quotations");
  // revising starts from the lines the server has now
  const current = useQuery({
    queryKey: ["admin", "quotation", revising?.id],
    enabled: !!revising,
    queryFn: () => dataOrThrow(api.GET("/api/admin/quotations/{id}", { params: { path: { id: revising!.id } } })),
  });
  const label = revising ? t("reviseTitle", { revision: revising.revision }) : t("writeTitle", { name });

  if (revising && !current.data) {
    return (
      <Panel label={label} onSubmit={() => undefined}>
        {current.isError ? (
          <FormProblem error={current.error} onRetry={() => void current.refetch()} />
        ) : (
          <Skeleton className="h-24 w-full rounded-[var(--radius)]" />
        )}
      </Panel>
    );
  }

  const start: Line[] = current.data
    ? current.data.lines.map((l, i) => ({
        key: i,
        description: l.description.en,
        price: (l.priceSen / 100).toFixed(2),
      }))
    : [{ key: 0, description: "", price: "" }];
  return (
    <LinesForm
      label={label}
      request={request}
      revising={revising}
      start={start}
      startDays={current.data ? String(current.data.daysNeeded) : ""}
      onCancel={onCancel}
      onDone={onDone}
    />
  );
}

function LinesForm({
  label,
  request,
  revising,
  start,
  startDays,
  onCancel,
  onDone,
}: {
  label: string;
  request: InboxRequest;
  revising: Summary | undefined;
  start: Line[];
  startDays: string;
  onCancel: () => void;
  onDone: Done;
}) {
  const t = useTranslations("quotations");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [lines, setLines] = useState(start);
  const [days, setDays] = useState(startDays);
  const [checked, setChecked] = useState(false);

  const priced = lines.map((l) => ({ description: l.description.trim(), priceSen: toSen(l.price) }));
  const daysNeeded = /^\d{1,2}$/.test(days.trim()) ? Number(days) : null;
  const valid = priced.every((l) => l.description && l.priceSen !== null) && daysNeeded !== null;

  const send = useMutation({
    mutationFn: () => {
      const body = {
        lines: priced.map((l) => ({ description: l.description, priceSen: l.priceSen! })),
        daysNeeded: daysNeeded!,
      };
      return dataOrThrow(
        revising
          ? api.POST("/api/admin/quotations/{id}/revise", { params: { path: { id: revising.id } }, body })
          : api.POST("/api/admin/quotations", { body: { requestId: request.id, ...body } }),
      );
    },
    onSuccess: (q) => {
      void queryClient.invalidateQueries({ queryKey: inboxKey(request.branchId) });
      onDone(
        t("sent", {
          revision: q.revision,
          total: formatRm(q.totalSen, locale),
          deposit: formatRm(q.depositSen, locale),
          date: formatMyt(q.expiresAt, locale, "date"),
        }),
      );
    },
  });

  const set = (key: number, patch: Partial<Line>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const nextKey = Math.max(...lines.map((l) => l.key)) + 1;

  return (
    <Panel
      label={label}
      onSubmit={() => {
        setChecked(true);
        if (valid) send.mutate();
      }}
    >
      <ol className="flex flex-col gap-3">
        {lines.map((l, i) => {
          const badPrice = checked && toSen(l.price) === null;
          return (
            <li key={l.key} className="grid grid-cols-[1fr_auto] items-start gap-2 sm:grid-cols-[1fr_9rem_auto]">
              <TextField
                value={l.description}
                onChange={(description) => set(l.key, { description })}
                isInvalid={checked && !l.description.trim()}
                maxLength={200}
                className="col-span-2 sm:col-span-1"
              >
                <Label>
                  <span className="sr-only">{t("lineN", { n: i + 1 })}:</span> {t("item")}
                </Label>
                <Input />
              </TextField>
              <TextField value={l.price} onChange={(price) => set(l.key, { price })} isInvalid={badPrice}>
                <Label>
                  <span className="sr-only">{t("lineN", { n: i + 1 })}:</span> {t("price")}
                </Label>
                <Input inputMode="decimal" className="tabular-nums" />
                <FieldError>{t("badPrice")}</FieldError>
              </TextField>
              {lines.length > 1 && (
                <CloseButton
                  aria-label={t("removeLine", { n: i + 1 })}
                  className="mt-7"
                  onPress={() => setLines(lines.filter((x) => x.key !== l.key))}
                />
              )}
            </li>
          );
        })}
      </ol>
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        onPress={() => setLines([...lines, { key: nextKey, description: "", price: "" }])}
      >
        {t("addLine")}
      </Button>
      <TextField value={days} onChange={setDays} isInvalid={checked && daysNeeded === null} className="max-w-40">
        <Label>{t("daysNeeded")}</Label>
        <Input inputMode="numeric" />
      </TextField>
      <Description>{t("expiryNote")}</Description>
      {send.isError && <FormProblem error={send.error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm" isPending={send.isPending}>
          {revising ? t("sendRevision") : t("send")}
        </Button>
        <Button variant="secondary" size="sm" onPress={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </Panel>
  );
}

export function VisitForm({
  request,
  name,
  today,
  onCancel,
  onDone,
}: {
  request: InboxRequest;
  name: string;
  today: string;
  onCancel: () => void;
  onDone: Done;
}) {
  const t = useTranslations("quotations");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(today);
  const [start, setStart] = useState<string | null>(null);

  const starts = useQuery({
    queryKey: ["admin", "visit-starts", request.id, date],
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/admin/quotation-requests/{id}/inspection-visit/availability", {
          params: { path: { id: request.id }, query: { date } },
        }),
      ),
  });
  const chosen = starts.data?.starts.find((s) => start && Date.parse(s.start) === Date.parse(start));

  const book = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/quotation-requests/{id}/inspection-visit", {
          params: { path: { id: request.id } },
          body: { start: chosen!.start },
        }),
      ),
    onSuccess: (visit) => {
      void queryClient.invalidateQueries({ queryKey: inboxKey(request.branchId) });
      onDone(t("visitBooked", { code: visit.code, start: formatMyt(visit.start, locale), bay: visit.bay.code }));
    },
    onError: (error) => {
      if (["just-taken", "start-not-offered"].includes(problemInfo(error).slug)) {
        setStart(null);
        void queryClient.invalidateQueries({ queryKey: ["admin", "visit-starts", request.id] });
      }
    },
  });

  const goTo = (day: string) => {
    setDate(day);
    setStart(null);
  };

  return (
    <Panel label={t("visitTitle", { name })} onSubmit={() => chosen && book.mutate()}>
      <p className="text-sm text-muted">{t("visitLead")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" isDisabled={date <= today} onPress={() => goTo(shiftDay(date, -1))}>
          {t("previousDay")}
        </Button>
        <p className="font-semibold">
          <span className="sr-only">{t("day")}:</span> {formatDay(date, locale)}
        </p>
        <Button variant="secondary" size="sm" onPress={() => goTo(shiftDay(date, 1))}>
          {t("nextDay")}
        </Button>
      </div>
      {starts.isError ? (
        <FormProblem error={starts.error} onRetry={() => void starts.refetch()} />
      ) : !starts.data ? (
        <div role="status" aria-label={t("loadingTimes")} className="grid grid-cols-4 gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-9 rounded-[var(--radius)]" />
          ))}
        </div>
      ) : starts.data.starts.length === 0 ? (
        <p className="text-sm font-semibold">{t("noTimes", { day: formatDay(date, locale) })}</p>
      ) : (
        <TimeGrid availability={starts.data} value={start} onChange={setStart} />
      )}
      {book.isError && <FormProblem error={book.error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm" isDisabled={!chosen} isPending={book.isPending}>
          {t("book")}
        </Button>
        <Button variant="secondary" size="sm" onPress={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </Panel>
  );
}
