"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Alert, Button, Chip, Label, Radio, RadioGroup, Skeleton } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { UseMutationResult } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useDropOff } from "@/components/bookings/drop-off";
import { LostLink } from "@/components/club/lost-link";
import { BottomBar, choiceCard } from "@/components/club/parts";
import { ProblemAlert, ProblemState } from "@/components/problem-state";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { useCountdown } from "@/lib/countdown";
import { mytDay } from "@/lib/board";
import { BOOKING_CALLS, bookingKey } from "@/lib/bookings";
import type { BookingDetail } from "@/lib/bookings";
import { HOME_KEY, localName } from "@/lib/club";
import type { Checkout, OnlineMethod } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatRm, intlLocale } from "@/lib/format";
import { clubJobKey } from "@/lib/jobs";

const REDIRECT_MS = 2500;
const RESYNC_MS = 10_000;

const clockFace = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export function MockPayment({ id }: { id: string }) {
  const t = useTranslations("club.pay");
  const tStates = useTranslations("states");
  const queryClient = useQueryClient();
  const key = ["club", "checkout", id];
  const checkout = useQuery({
    queryKey: key,
    queryFn: () => dataOrThrow(api.GET("/api/club/checkouts/{id}", { params: { path: { id } } })),
    // the Demo Clock can jump mid-hold, so ask again now and then and on coming back to the tab
    refetchInterval: (query) => (query.state.data?.status === "open" ? RESYNC_MS : false),
    refetchOnWindowFocus: "always",
  });
  // the server counts on the Demo Clock, so the countdown starts from its secondsLeft
  const until = checkout.data ? checkout.dataUpdatedAt + checkout.data.secondsLeft * 1000 : null;
  // never more than the server said, even before the first tick
  const left = Math.min(useCountdown(until), checkout.data?.secondsLeft ?? 0);

  const simulate = useMutation({
    mutationFn: (body: { method: OnlineMethod; outcome: Outcome }) =>
      dataOrThrow(api.POST("/api/club/checkouts/{id}/simulate", { params: { path: { id } }, body })),
    onSuccess: (result) => {
      queryClient.setQueryData(key, result.checkout);
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
      // the summary above read this Booking before it was paid
      const booking = result.checkout.booking;
      if (booking) {
        void queryClient.invalidateQueries({ queryKey: bookingKey("club", booking.id), refetchType: "all" });
      }
      if (result.checkout.job) void queryClient.invalidateQueries({ queryKey: clubJobKey(result.checkout.job.id) });
    },
  });

  const ranOut = useRef(false);
  const openButDone = checkout.data?.status === "open" && left === 0;
  useEffect(() => {
    if (!openButDone || ranOut.current) return;
    ranOut.current = true;
    void checkout.refetch();
  }, [openButDone, checkout]);

  if (checkout.isPending) {
    return (
      <div role="status" aria-label={tStates("loading")} className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48 rounded-[var(--radius)]" />
        <Skeleton className="h-40 w-full rounded-[var(--radius)]" />
        <Skeleton className="h-12 w-full rounded-[var(--radius)]" />
      </div>
    );
  }
  if (checkout.isError) {
    if (problemInfo(checkout.error).slug === "not-found") return <PaymentNotFound />;
    return <ProblemState error={checkout.error} onRetry={() => void checkout.refetch()} />;
  }

  const data = checkout.data;
  // a Job's bill goes back to its Job, a Quotation's Deposit to its Quotation, a Booking's to New Booking
  const jobPage = data.job ? `/jobs/${data.job.id}` : null;
  const again = jobPage ?? (data.quotationRequestId ? `/quotes/${data.quotationRequestId}` : "/book");
  const lateSimulate = simulate.isError && problemInfo(simulate.error).slug === "checkout-expired";
  const bookingPage = data.booking ? `/bookings/${data.booking.id}?booked=1` : null;
  if (data.status === "succeeded") return <Paid jobPage={jobPage} bookingPage={bookingPage} />;
  const failed = data.status === "failed";
  const holdOver = data.status === "expired" || openButDone || lateSimulate;
  // a plain Booking's Deposit can book the same time again in one tap
  if ((failed || holdOver) && data.booking && !jobPage && !data.quotationRequestId) {
    return <BookingReleased id={data.booking.id} title={t(failed ? "failedTitle" : "expiredTitle")} />;
  }
  if (failed) {
    const body = jobPage ? t("failedJobBody") : t("failedBody");
    return <Result title={t("failedTitle")} body={body} link={{ href: again, label: t("bookAgain") }} />;
  }
  if (holdOver) {
    const body = jobPage ? t("expiredJobBody") : t("expiredBody");
    return <Result title={t("expiredTitle")} body={body} link={{ href: again, label: t("bookAgain") }} />;
  }
  return <PayForm checkout={data} left={left} simulate={simulate} />;
}

type Outcome = "success" | "failure";
type Simulate = UseMutationResult<{ outcome: string } | undefined, unknown, { method: OnlineMethod; outcome: Outcome }>;

function PayForm({ checkout, left, simulate }: { checkout: Checkout; left: number; simulate: Simulate }) {
  const t = useTranslations("club.pay");
  const locale = useLocale();
  const [method, setMethod] = useState<OnlineMethod>(checkout.methods[0] ?? "duitnow_qr");
  const run = (outcome: Outcome) => simulate.mutate({ method, outcome });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="wg-display text-2xl font-bold">{t(checkout.purpose)}</h1>
        <Chip size="sm" color="accent">
          {t("demo")}
        </Chip>
      </div>
      <p className="text-sm text-muted">{t("demoNote")}</p>

      <section className="flex flex-col gap-4 rounded-[var(--radius)] border border-border bg-surface p-5">
        {checkout.booking && <BookingSummary id={checkout.booking.id} code={checkout.booking.code} />}
        {checkout.job && <p className="text-sm text-muted">{t("forJob", { code: checkout.job.code })}</p>}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col">
            <span className="text-xs text-muted">{t("amount")}</span>
            <span className="wg-display text-3xl font-bold tabular-nums">{formatRm(checkout.amountSen, locale)}</span>
          </div>
          <div className="flex flex-col items-end">
            <span className="text-xs text-muted">{t("holdEnds")}</span>
            <span role="timer" aria-label={t("holdEnds")} className="wg-display text-2xl font-bold tabular-nums">
              {clockFace(left)}
            </span>
          </div>
        </div>
      </section>

      {simulate.isError && (
        <Landing>
          <ProblemAlert problem={problemInfo(simulate.error)} />
        </Landing>
      )}
      {/* a decline keeps the hold, so the same page takes another try */}
      {!simulate.isPending && simulate.data?.outcome === "failed" && (
        <Landing>
          <Alert status="danger" role="alert">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{t("declinedTitle")}</Alert.Title>
              <Alert.Description>{t(checkout.job ? "declinedJobBody" : "declinedBody")}</Alert.Description>
            </Alert.Content>
          </Alert>
        </Landing>
      )}

      <RadioGroup
        aria-label={t("method")}
        value={method}
        onChange={(v) => setMethod(v as OnlineMethod)}
        className="flex flex-col gap-2"
      >
        <span className="text-sm font-semibold">{t("method")}</span>
        {checkout.methods.map((m) => (
          <Radio key={m} value={m} className={choiceCard}>
            <Radio.Content>
              <Radio.Control>
                <Radio.Indicator />
              </Radio.Control>
              <Label>{t(`methods.${m}`)}</Label>
            </Radio.Content>
          </Radio>
        ))}
      </RadioGroup>

      <BottomBar>
        <Button
          variant="primary"
          size="lg"
          fullWidth
          isPending={simulate.isPending && simulate.variables?.outcome === "success"}
          isDisabled={simulate.isPending}
          onPress={() => run("success")}
        >
          {t("success")}
        </Button>
        <Button
          variant="secondary"
          fullWidth
          isPending={simulate.isPending && simulate.variables?.outcome === "failure"}
          isDisabled={simulate.isPending}
          onPress={() => run("failure")}
        >
          {t("failure")}
        </Button>
      </BottomBar>
    </>
  );
}

// the pay button sits far below this, so go to it as it appears
function Landing({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView?.({ block: "center" });
  }, []);
  return (
    <div ref={box} tabIndex={-1} className="outline-none">
      {children}
    </div>
  );
}

// what the Deposit is for, so nobody pays without seeing the car, place and time
function BookingSummary({ id, code }: { id: string; code: string }) {
  const t = useTranslations("club.pay");
  const tBooking = useTranslations("club.booking");
  const locale = useLocale();
  const dropOff = useDropOff();
  const detail = useQuery({ queryKey: bookingKey("club", id), queryFn: () => BOOKING_CALLS.club.detail(id) });
  if (!detail.data) {
    return detail.isPending ? (
      <Skeleton className="h-24 w-full rounded-[var(--radius)]" />
    ) : (
      <p className="text-sm text-muted">{t("forBooking", { code })}</p>
    );
  }
  const b = detail.data;
  const car = [[b.vehicle.make, b.vehicle.model].filter(Boolean).join(" "), b.vehicle.plate]
    .filter(Boolean)
    .join(" · ");
  const rows = [
    [tBooking("vehicle"), car],
    [tBooking("branch"), localName(b.branch.name, locale)],
    [t("when"), dropOff(b.start, b.readyAt, "dateTime")],
    [
      tBooking("services"),
      new Intl.ListFormat(intlLocale(locale)).format(b.lines.map((l) => localName(l.name, locale))),
    ],
  ];
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted">{t("forBooking", { code })}</p>
      <dl className="flex flex-col gap-1.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[5.5rem_1fr] gap-2">
            <dt className="text-muted">{label}</dt>
            <dd className="font-semibold text-pretty">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted">{t("rest")}</p>
    </div>
  );
}

function Paid({ jobPage, bookingPage }: { jobPage: string | null; bookingPage: string | null }) {
  const t = useTranslations("club.pay");
  const router = useRouter();
  const next = jobPage ?? bookingPage ?? "/";
  useEffect(() => {
    const timer = setTimeout(() => router.replace(next), REDIRECT_MS);
    return () => clearTimeout(timer);
  }, [router, next]);
  if (jobPage) {
    return (
      <Result
        title={t("paidJobTitle")}
        body={t("paidJobBody")}
        link={{ href: jobPage, label: t("backToJob") }}
        tone="good"
      />
    );
  }
  const link = bookingPage ? { href: bookingPage, label: t("seeBooking") } : { href: "/", label: t("goHome") };
  return <Result title={t("paidTitle")} body={t("paidBody")} link={link} tone="good" />;
}

function Result({
  title,
  body,
  link,
  tone = "plain",
}: {
  title: string;
  body?: string;
  link: { href: string; label: string };
  tone?: "good" | "plain";
}) {
  return (
    <section
      aria-live="polite"
      className={`flex flex-col items-start gap-3 rounded-[var(--radius)] border bg-surface p-5 ${tone === "good" ? "border-accent" : "border-border"}`}
    >
      <h1 className="wg-display text-xl font-bold">{title}</h1>
      {body && <p className="text-sm text-muted">{body}</p>}
      <Link href={link.href} className={buttonVariants({ variant: tone === "good" ? "primary" : "secondary" })}>
        {link.label}
      </Link>
    </section>
  );
}

// a payment link that's wrong or someone else's: nothing to pay, so nothing was taken
export function PaymentNotFound() {
  const t = useTranslations("club.pay");
  return (
    <LostLink
      title={t("notFound")}
      body={t("notFoundBody")}
      money={t("nothingCharged")}
      to={{ href: "/", label: t("seeBookings") }}
    />
  );
}

const SLOT_GONE = ["just-taken", "start-not-offered"];

const bookingOptions = (branchId: string, vehicleId: string) =>
  dataOrThrow(api.GET("/api/club/booking/options", { params: { query: { branchId, vehicleId } } }));

// New Booking with the same car, Branch, Services and day already picked
function pickAgainHref(b: BookingDetail, codes: string[]) {
  const query = new URLSearchParams({ vehicle: b.vehicle.id, branch: b.branch.id, day: mytDay(b.start) });
  if (codes.length > 0) query.set("services", codes.join(","));
  return `/book?${query.toString()}`;
}

// the Bay time went back when the payment failed or the hold ran out; this asks for the same time as a new Booking
function BookingReleased({ id, title }: { id: string; title: string }) {
  const t = useTranslations("club.pay");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: bookingKey("club", id),
    queryFn: () => BOOKING_CALLS.club.detail(id) as Promise<BookingDetail>,
  });
  const b = detail.data;
  // the same query New Booking makes, so the Service codes for its link come from the cache there too
  const options = useQuery({
    queryKey: ["club", "booking-options", b?.branch.id, b?.vehicle.id],
    enabled: !!b,
    queryFn: () => bookingOptions(b!.branch.id, b!.vehicle.id),
  });
  const serviceIds = (b?.lines ?? []).flatMap((l) => (l.serviceId ? [l.serviceId] : []));
  const codes = serviceIds.flatMap((sid) => options.data?.services.find((s) => s.id === sid)?.code ?? []);

  const again = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/club/bookings", {
          body: { branchId: b!.branch.id, vehicleId: b!.vehicle.id, serviceIds, start: b!.start },
        }),
      ),
    onSuccess: (booking) => {
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
      router.push(booking.checkoutId ? `/pay/${booking.checkoutId}` : `/bookings/${booking.id}?booked=1`);
    },
  });
  const slug = again.isError ? problemInfo(again.error).slug : null;
  // the time's gone, or the Terms changed: either way New Booking takes it from here
  const pickInstead =
    slug === "terms-not-accepted" ? "termsChanged" : slug && SLOT_GONE.includes(slug) ? "slotGone" : null;
  const tap = (variant: "primary" | "secondary") => `${buttonVariants({ variant })} min-h-11 w-full`;

  return (
    <section
      aria-live="polite"
      className="flex flex-col gap-4 rounded-[var(--radius)] border border-border bg-surface p-5"
    >
      <div className="flex flex-col gap-2">
        <h1 className="wg-display text-xl font-bold">{title}</h1>
        <p className="text-sm text-pretty text-muted">
          {b
            ? t("releasedBody", { time: formatMyt(b.start, locale), branch: localName(b.branch.name, locale) })
            : t("failedBody")}
        </p>
      </div>
      {pickInstead && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t(pickInstead)}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}
      {again.isError && !pickInstead && <ProblemAlert problem={problemInfo(again.error)} />}
      {detail.isPending && <Skeleton className="h-11 w-full rounded-[var(--radius)]" />}
      {b && !pickInstead && (
        <Button
          variant="primary"
          size="lg"
          fullWidth
          isPending={again.isPending || again.isSuccess}
          onPress={() => again.mutate()}
        >
          {t("tryAgain")}
        </Button>
      )}
      <Link href={b ? pickAgainHref(b, codes) : "/book"} className={tap(b && !pickInstead ? "secondary" : "primary")}>
        {t("pickAnother")}
      </Link>
    </section>
  );
}
