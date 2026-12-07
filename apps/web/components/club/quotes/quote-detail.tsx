"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Button, Checkbox, Label, Skeleton } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { DayPicker, TimeGrid } from "@/components/club/booking/pickers";
import { BottomBar, Section } from "@/components/club/parts";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { mytDay, shiftDay } from "@/lib/board";
import { localName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatDay, formatRm } from "@/lib/format";
import { memberQuoteState } from "@/lib/quotes";
import type { ClubQuoteRequest, Quotation } from "@/lib/quotes";
import { QUOTES_KEY, QuoteStateChip, branchLabel, carName, useQuoteNames, useQuoteRequests } from "./my-quotes";
import { QuoteProblem } from "./problems";

const quotationKey = (id: string | undefined) => ["club", "quotation", id] as const;

export function QuoteDetail({ id }: { id: string }) {
  const t = useTranslations("club.quotes");
  const tStates = useTranslations("states");
  const locale = useLocale();
  const quotes = useQuoteRequests();
  const names = useQuoteNames();
  const request = quotes.data?.requests.find((r) => r.id === id);
  const quotationId = request?.quotation?.id;
  const quotation = useQuery({
    queryKey: quotationKey(quotationId),
    enabled: !!quotationId,
    queryFn: () => dataOrThrow(api.GET("/api/club/quotations/{id}", { params: { path: { id: quotationId! } } })),
  });

  const back = (
    <Link href="/quotes" className="self-start text-sm font-semibold underline-offset-4 hover:underline">
      <span aria-hidden="true">← </span>
      {t("back")}
    </Link>
  );

  if (quotes.isError) return <ProblemState error={quotes.error} onRetry={() => void quotes.refetch()} />;
  if (!quotes.data) return <PageSkeleton label={tStates("loading")} rows={4} />;
  if (!request) {
    return (
      <>
        {back}
        <EmptyState title={t("notFound")} />
      </>
    );
  }

  const branch = branchLabel(names.branches.data?.branches, request.branchId, locale);
  let body;
  if (!quotationId) {
    body = <Waiting request={request} branch={branch} />;
  } else if (quotation.isError) {
    body = <ProblemState error={quotation.error} onRetry={() => void quotation.refetch()} />;
  } else if (!quotation.data) {
    body = <PageSkeleton label={tStates("loading")} rows={3} />;
  } else {
    body = <QuotationView request={request} quotation={quotation.data} branch={branch} />;
  }
  const state = memberQuoteState({ status: request.status, quotation: quotation.data ?? request.quotation });

  return (
    <>
      {back}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-start justify-between gap-3">
          <h1 className="wg-display min-w-0 text-2xl font-bold break-words">
            {carName(names.vehicles.data?.vehicles, request.vehicleId)}
          </h1>
          <QuoteStateChip state={state} />
        </div>
        <p className="text-sm text-muted">
          {[branch, t("asked", { date: formatMyt(request.createdAt, locale, "date") })].filter(Boolean).join(" · ")}
        </p>
        <p className="text-sm break-words">{request.coverage}</p>
      </div>
      {body}
    </>
  );
}

function Waiting({ request, branch }: { request: ClubQuoteRequest; branch: string }) {
  const t = useTranslations("club.quotes");
  const state = memberQuoteState(request);
  const [title, body] =
    state === "inspection"
      ? [t("inspectionTitle"), t("inspectionBody", { branch })]
      : state === "closed"
        ? [t("states.closed"), t("closedNote")]
        : [t("waitingTitle", { branch }), t("waitingBody")];
  return (
    <section className="flex flex-col gap-2 rounded-[var(--radius)] border border-dashed border-border bg-surface p-5">
      <h2 className="wg-display text-lg font-semibold">{title}</h2>
      <p className="text-sm text-muted">{body}</p>
    </section>
  );
}

function QuotationView({
  request,
  quotation,
  branch,
}: {
  request: ClubQuoteRequest;
  quotation: Quotation;
  branch: string;
}) {
  const t = useTranslations("club.quotes");
  const locale = useLocale();
  const state = memberQuoteState({ status: request.status, quotation });
  const open = quotation.status === "issued";
  const row = "flex items-baseline justify-between gap-3";

  const note = {
    expired: t("expiredNote", { branch }),
    accepted: t("acceptedNote"),
    declined: t("declinedNote"),
    revised: t("revisedNote"),
    closed: t("closedNote"),
  }[state as string];

  return (
    <>
      {note && (
        <Alert status={state === "expired" ? "warning" : state === "accepted" ? "success" : "default"}>
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{note}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}

      <Section title={t("lines")}>
        <dl className="flex flex-col gap-2 text-sm">
          {quotation.lines.map((l) => (
            <div key={l.id} className={row}>
              <dt className="min-w-0 break-words">{localName(l.description, locale)}</dt>
              <dd className="shrink-0 tabular-nums">{formatRm(l.priceSen, locale)}</dd>
            </div>
          ))}
          <div className={`${row} border-t border-separator pt-2`}>
            <dt className="font-semibold">{t("total")}</dt>
            <dd className="wg-display text-lg font-bold tabular-nums">{formatRm(quotation.totalSen, locale)}</dd>
          </div>
          {quotation.depositSen > 0 && (
            <div className={row}>
              <dt className="font-semibold">{t("deposit")}</dt>
              <dd className="font-semibold tabular-nums">{formatRm(quotation.depositSen, locale)}</dd>
            </div>
          )}
        </dl>
        <ul className="flex flex-col gap-0.5 text-xs text-muted">
          {quotation.revision > 1 && <li>{t("revision", { revision: quotation.revision })}</li>}
          <li>{t("daysNeeded", { days: quotation.daysNeeded })}</li>
          <li>{t("validUntil", { date: formatMyt(quotation.expiresAt, locale, "date") })}</li>
          {quotation.issuedBy.displayName && <li>{t("issuedBy", { name: quotation.issuedBy.displayName })}</li>}
        </ul>
      </Section>

      {open && <Accept request={request} quotation={quotation} />}
    </>
  );
}

function Accept({ request, quotation }: { request: ClubQuoteRequest; quotation: Quotation }) {
  const t = useTranslations("club.quotes");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });
  // the Booking Terms version comes with the booking options for this car and Branch
  const options = useQuery({
    queryKey: ["club", "booking-options", request.branchId, request.vehicleId],
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/club/booking/options", {
          params: { query: { branchId: request.branchId, vehicleId: request.vehicleId } },
        }),
      ),
  });
  const today = clock.data ? mytDay(clock.data.now) : null;
  const [picked, setPicked] = useState<string | null>(null);
  const [weekStart, setWeekStart] = useState<string | null>(null);
  const date = picked ?? today;
  const [start, setStart] = useState<string | null>(null);
  const [termsOk, setTermsOk] = useState(false);
  const [declining, setDeclining] = useState(false);

  const starts = useQuery({
    queryKey: ["club", "quote-starts", quotation.id, date],
    enabled: !!date,
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/club/quotations/{id}/availability", {
          params: { path: { id: quotation.id }, query: { date: date! } },
        }),
      ),
  });
  const chosen = starts.data?.starts.find((s) => start && Date.parse(s.start) === Date.parse(start));
  const terms = options.data?.terms;
  const needsTerms = !!terms && !terms.acceptedAt;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: QUOTES_KEY });
    void queryClient.invalidateQueries({ queryKey: quotationKey(quotation.id) });
  };

  const accept = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/club/quotations/{id}/accept", {
          params: { path: { id: quotation.id } },
          body: { start: chosen!.start, ...(needsTerms ? { acceptTermsVersion: terms.version } : {}) },
        }),
      ),
    onSuccess: (booking) => {
      void queryClient.invalidateQueries({ queryKey: ["club", "home"] });
      if (booking.checkoutId) router.push(`/pay/${booking.checkoutId}`);
      else refresh();
    },
    onError: (error) => {
      const { slug } = problemInfo(error);
      if (slug === "just-taken" || slug === "start-not-offered") {
        setStart(null);
        void queryClient.invalidateQueries({ queryKey: ["club", "quote-starts"] });
      }
      if (slug === "quotation-expired" || slug === "quotation-closed") refresh();
    },
  });

  const decline = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/club/quotations/{id}/decline", { params: { path: { id: quotation.id } } })),
    onSuccess: (declined) => {
      queryClient.setQueryData(quotationKey(quotation.id), declined);
      void queryClient.invalidateQueries({ queryKey: QUOTES_KEY });
    },
  });

  if (accept.data && !accept.data.checkoutId) {
    return (
      <section className="flex flex-col items-start gap-3 rounded-[var(--radius)] border border-border bg-surface p-5">
        <h2 className="wg-display text-xl font-bold">{t("bookedTitle")}</h2>
        <p>
          {t("bookedBody", {
            start: formatMyt(accept.data.start, locale),
            ready: formatMyt(accept.data.readyAt, locale),
          })}
        </p>
        <Link href="/" className={buttonVariants({ variant: "primary" })}>
          {t("goHome")}
        </Link>
      </section>
    );
  }

  const goTo = (day: string) => {
    setPicked(day);
    setStart(null);
    const from = weekStart ?? today!;
    if (day < from || day > shiftDay(from, 6)) setWeekStart(day);
  };
  const deposit = quotation.depositSen;
  const canSubmit = !!chosen && (!needsTerms || termsOk) && !accept.isPending;

  return (
    <>
      <Section title={t("pickStart")}>
        {!today || !date ? (
          <Skeleton className="h-16 w-full rounded-[var(--radius)]" />
        ) : (
          <DayPicker today={today} weekStart={weekStart ?? today} value={date} onChange={goTo} onWeek={setWeekStart} />
        )}
        {starts.isError ? (
          <QuoteProblem error={starts.error} onRetry={() => void starts.refetch()} />
        ) : !starts.data ? (
          <div role="status" aria-label={t("loadingTimes")} className="grid grid-cols-4 gap-2">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-9 rounded-[var(--radius)]" />
            ))}
          </div>
        ) : starts.data.starts.length === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-dashed border-border p-4">
            <p className="font-semibold">{t("noTimes", { day: formatDay(date!, locale) })}</p>
            <Button variant="secondary" size="sm" onPress={() => goTo(shiftDay(date!, 1))}>
              {t("tryDay", { day: formatDay(shiftDay(date!, 1), locale) })}
            </Button>
          </div>
        ) : (
          <>
            <TimeGrid availability={{ hours: null, starts: starts.data.starts }} value={start} onChange={setStart} />
            {chosen && (
              <p className="text-sm font-semibold">
                {t("dropOff", { start: formatMyt(chosen.start, locale), ready: formatMyt(chosen.readyAt, locale) })}
              </p>
            )}
            {starts.data.depositSen > 0 && (
              <p className="text-xs text-muted">{t("hold", { minutes: starts.data.holdMinutes })}</p>
            )}
          </>
        )}
      </Section>

      {terms &&
        (needsTerms ? (
          <Checkbox isSelected={termsOk} onChange={setTermsOk}>
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label>{t("terms", { version: terms.version })}</Label>
            </Checkbox.Content>
          </Checkbox>
        ) : (
          <p className="text-sm text-muted">{t("termsAccepted")}</p>
        ))}

      {accept.isError && <QuoteProblem error={accept.error} />}
      {decline.isError && <QuoteProblem error={decline.error} />}

      {declining ? (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content className="flex flex-col items-start gap-2">
            <Alert.Title>{t("declineAsk")}</Alert.Title>
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" size="sm" isPending={decline.isPending} onPress={() => decline.mutate()}>
                {t("declineYes")}
              </Button>
              <Button variant="secondary" size="sm" onPress={() => setDeclining(false)}>
                {t("keep")}
              </Button>
            </div>
          </Alert.Content>
        </Alert>
      ) : (
        <Button variant="ghost" className="self-start" onPress={() => setDeclining(true)}>
          {t("decline")}
        </Button>
      )}

      <BottomBar>
        <Button
          variant="primary"
          fullWidth
          size="lg"
          isDisabled={!canSubmit}
          isPending={accept.isPending}
          onPress={() => accept.mutate()}
        >
          {deposit > 0 ? t("pay", { amount: formatRm(deposit, locale) }) : t("confirm")}
        </Button>
      </BottomBar>
    </>
  );
}
