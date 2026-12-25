"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Button, Checkbox, Label, Skeleton } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { DayPicker } from "@/components/club/booking/pickers";
import { LostLink } from "@/components/club/lost-link";
import { BottomBar, Section } from "@/components/club/parts";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { TimeGrid, TimesSkeleton, useStartChoice } from "@/components/start-times";
import { PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { mytDay, shiftDay } from "@/lib/board";
import { HOME_KEY, localName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatDay, formatRm } from "@/lib/format";
import { TermsLink } from "@/components/deposit-rules";
import { QUOTATIONS_KEY, QUOTATION_STARTS_KEY, memberQuotationState, quotationKey } from "@/lib/quotations";
import type { ClubQuotationRequest, Quotation } from "@/lib/quotations";
import {
  QuotationRequestHeader,
  STATES,
  branchLabel,
  useQuotationNames,
  useQuotationRequests,
  vehicleLabel,
} from "./shared";

export function QuotationDetail({ id }: { id: string }) {
  const t = useTranslations("club.quotations");
  const tStates = useTranslations("states");
  const locale = useLocale();
  const requests = useQuotationRequests();
  const names = useQuotationNames();
  const request = requests.data?.requests.find((r) => r.id === id);
  const quotationId = request?.quotation?.id;
  const quotation = useQuery({
    queryKey: quotationKey(quotationId),
    enabled: !!quotationId,
    queryFn: () => dataOrThrow(api.GET("/api/club/quotations/{id}", { params: { path: { id: quotationId! } } })),
  });

  const back = <BackLink href="/quotes">{t("back")}</BackLink>;

  if (requests.isError) return <ProblemState error={requests.error} onRetry={() => void requests.refetch()} />;
  if (!requests.data) return <PageSkeleton label={tStates("loading")} rows={4} />;
  if (!request) return <QuotationNotFound />;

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

  return (
    <>
      {back}
      <QuotationRequestHeader
        request={request}
        state={memberQuotationState({ status: request.status, quotation: quotation.data ?? request.quotation })}
        vehicle={vehicleLabel(names.vehicles.data?.vehicles, request.vehicleId)}
        branch={branch}
        heading="h1"
      />
      {body}
    </>
  );
}

// not in the Member's own list: a wrong link, or another account's request
export function QuotationNotFound() {
  const t = useTranslations("club.quotations");
  return <LostLink title={t("notFound")} body={t("notFoundBody")} to={{ href: "/quotes", label: t("seeAll") }} />;
}

function Waiting({ request, branch }: { request: ClubQuotationRequest; branch: string }) {
  const t = useTranslations("club.quotations");
  const { waiting } = STATES[memberQuotationState(request)];
  if (!waiting) return null;
  return (
    <section className="flex flex-col gap-2 rounded-[var(--radius)] border border-dashed border-border bg-surface p-5">
      <h2 className="wg-display text-lg font-semibold">{t(waiting.title, { branch })}</h2>
      <p className="text-sm text-muted">{t(waiting.body, { branch })}</p>
    </section>
  );
}

function QuotationView({
  request,
  quotation,
  branch,
}: {
  request: ClubQuotationRequest;
  quotation: Quotation;
  branch: string;
}) {
  const t = useTranslations("club.quotations");
  const locale = useLocale();
  const { note } = STATES[memberQuotationState({ status: request.status, quotation })];
  // only an open Quotation has a Deposit still to pay
  const open = quotation.status === "issued";
  const row = "flex items-baseline justify-between gap-3";

  return (
    <>
      {note && (
        <Alert status={note.status}>
          <Alert.Indicator />
          <Alert.Content className="flex flex-col items-start gap-2">
            <Alert.Title>{t(note.key, { branch })}</Alert.Title>
            {quotation.status === "accepted" && quotation.bookingId && (
              <Link
                href={`/bookings/${quotation.bookingId}`}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                {t("viewBooking")}
              </Link>
            )}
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
          {open && quotation.depositSen > 0 && (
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

function Accept({ request, quotation }: { request: ClubQuotationRequest; quotation: Quotation }) {
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });
  // the Booking Terms version comes with the booking options for this Vehicle and Branch
  const options = useQuery({
    queryKey: ["club", "booking-options", request.branchId, request.vehicleId],
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/club/booking/options", {
          params: { query: { branchId: request.branchId, vehicleId: request.vehicleId } },
        }),
      ),
  });

  const failed = [clock, options].find((q) => q.isError);
  if (failed) {
    return (
      <>
        <ProblemState error={failed.error} onRetry={() => void failed.refetch()} />
        <Decline quotation={quotation} />
      </>
    );
  }
  if (!clock.data || !options.data) return <Skeleton className="h-40 w-full rounded-[var(--radius)]" />;
  return <AcceptForm quotation={quotation} today={mytDay(clock.data.now)} terms={options.data.terms} />;
}

type Terms = { version: number; acceptedAt: string | null } | null;

function AcceptForm({ quotation, today, terms }: { quotation: Quotation; today: string; terms: Terms }) {
  const t = useTranslations("club.quotations");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(today);
  const [weekStart, setWeekStart] = useState(today);
  const [termsOk, setTermsOk] = useState(false);

  const starts = useQuery({
    queryKey: [...QUOTATION_STARTS_KEY, quotation.id, date],
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/club/quotations/{id}/availability", {
          params: { path: { id: quotation.id }, query: { date } },
        }),
      ),
  });
  const { start, setStart, chosen, onRefused } = useStartChoice(starts.data?.starts, QUOTATION_STARTS_KEY);
  const needsTerms = !!terms && !terms.acceptedAt;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: QUOTATIONS_KEY });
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
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
      if (booking.checkoutId) router.push(`/pay/${booking.checkoutId}`);
      else refresh();
    },
    onError: (error) => {
      onRefused(error);
      if (["quotation-expired", "quotation-closed"].includes(problemInfo(error).slug)) refresh();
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
    setDate(day);
    setStart(null);
    if (day < weekStart || day > shiftDay(weekStart, 6)) setWeekStart(day);
  };
  const deposit = quotation.depositSen;
  const canSubmit = !!chosen && (!needsTerms || termsOk) && !accept.isPending;

  return (
    <>
      <Section title={t("pickStart")}>
        <DayPicker today={today} weekStart={weekStart} value={date} onChange={goTo} onWeek={setWeekStart} />
        {starts.isError ? (
          <ScreenProblem messages="club.quotations" error={starts.error} onRetry={() => void starts.refetch()} />
        ) : !starts.data ? (
          <TimesSkeleton label={t("loadingTimes")} />
        ) : starts.data.starts.length === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-dashed border-border p-4">
            <p className="font-semibold">{t("noTimes", { day: formatDay(date, locale) })}</p>
            <Button variant="secondary" size="sm" onPress={() => goTo(shiftDay(date, 1))}>
              {t("tryDay", { day: formatDay(shiftDay(date, 1), locale) })}
            </Button>
          </div>
        ) : (
          <>
            <TimeGrid
              label={t("time")}
              availability={{ hours: null, starts: starts.data.starts }}
              value={start}
              onChange={setStart}
            />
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
          <div className="flex flex-col">
            <Checkbox isSelected={termsOk} onChange={setTermsOk}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label>{t("terms")}</Label>
              </Checkbox.Content>
            </Checkbox>
            <TermsLink />
          </div>
        ) : (
          <p className="text-sm text-muted">{t("termsAccepted")}</p>
        ))}

      {accept.isError && <ScreenProblem messages="club.quotations" error={accept.error} />}
      <Decline quotation={quotation} />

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

function Decline({ quotation }: { quotation: Quotation }) {
  const t = useTranslations("club.quotations");
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const decline = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/club/quotations/{id}/decline", { params: { path: { id: quotation.id } } })),
    onSuccess: (declined) => {
      queryClient.setQueryData(quotationKey(quotation.id), declined);
      void queryClient.invalidateQueries({ queryKey: QUOTATIONS_KEY });
    },
  });

  return (
    <>
      {decline.isError && <ScreenProblem messages="club.quotations" error={decline.error} />}
      {asking ? (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content className="flex flex-col items-start gap-2">
            <Alert.Title>{t("declineAsk")}</Alert.Title>
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" size="sm" isPending={decline.isPending} onPress={() => decline.mutate()}>
                {t("declineYes")}
              </Button>
              <Button variant="secondary" size="sm" onPress={() => setAsking(false)}>
                {t("keep")}
              </Button>
            </div>
          </Alert.Content>
        </Alert>
      ) : (
        <Button variant="ghost" className="self-start" onPress={() => setAsking(true)}>
          {t("decline")}
        </Button>
      )}
    </>
  );
}
