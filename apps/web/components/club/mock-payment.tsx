"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, Chip, Label, Radio, RadioGroup, Skeleton } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { UseMutationResult } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BottomBar, choiceCard } from "@/components/club/parts";
import { ProblemAlert, ProblemState } from "@/components/problem-state";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { useCountdown } from "@/lib/countdown";
import { HOME_KEY } from "@/lib/club";
import type { Checkout, OnlineMethod } from "@/lib/club";
import { formatRm } from "@/lib/format";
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
    if (problemInfo(checkout.error).slug === "not-found") {
      return <Result title={t("notFound")} link={{ href: "/", label: t("goHome") }} />;
    }
    return <ProblemState error={checkout.error} onRetry={() => void checkout.refetch()} />;
  }

  const data = checkout.data;
  // a Job's bill goes back to its Job, a Quotation's Deposit to its Quotation, a Booking's to New Booking
  const jobPage = data.job ? `/jobs/${data.job.id}` : null;
  const again = jobPage ?? (data.quotationRequestId ? `/quotes/${data.quotationRequestId}` : "/book");
  const lateSimulate = simulate.isError && problemInfo(simulate.error).slug === "checkout-expired";
  const bookingPage = data.booking ? `/bookings/${data.booking.id}?booked=1` : null;
  if (data.status === "succeeded") return <Paid jobPage={jobPage} bookingPage={bookingPage} />;
  if (data.status === "failed") {
    const body = jobPage ? t("failedJobBody") : t("failedBody");
    return <Result title={t("failedTitle")} body={body} link={{ href: again, label: t("bookAgain") }} />;
  }
  if (data.status === "expired" || openButDone || lateSimulate) {
    const body = jobPage ? t("expiredJobBody") : t("expiredBody");
    return <Result title={t("expiredTitle")} body={body} link={{ href: again, label: t("bookAgain") }} />;
  }
  return <PayForm checkout={data} left={left} simulate={simulate} />;
}

type Outcome = "success" | "failure";
type Simulate = UseMutationResult<unknown, unknown, { method: OnlineMethod; outcome: Outcome }>;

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
        {checkout.booking && <p className="text-sm text-muted">{t("forBooking", { code: checkout.booking.code })}</p>}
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

      {simulate.isError && <ProblemAlert problem={problemInfo(simulate.error)} />}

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
