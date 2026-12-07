"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Button, Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { CancelPanel } from "@/components/bookings/cancel";
import { useDropOff } from "@/components/bookings/drop-off";
import { ReschedulePanel } from "@/components/bookings/reschedule";
import { CheckInQr } from "@/components/club/home";
import { Section } from "@/components/club/parts";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { problemInfo } from "@/lib/api/browser";
import { BOOKING_CALLS, bookingKey, isStaffView } from "@/lib/bookings";
import type { AdminBookingDetail, AnyBookingDetail, BookingSite } from "@/lib/bookings";
import { localName, vehicleName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatRm } from "@/lib/format";
import { useDuration } from "@/lib/labels";

type Status = AnyBookingDetail["status"];

const STATUS_COLOR: Record<Status, "accent" | "danger" | "default" | "success" | "warning"> = {
  tentative: "warning",
  confirmed: "success",
  checked_in: "accent",
  cancelled: "danger",
  no_show: "danger",
  released: "default",
};

export function BookingDetailScreen({ site, id }: { site: BookingSite; id: string }) {
  const t = useTranslations("bookingDetail");
  const tStates = useTranslations("states");
  const read = useQuery({ queryKey: bookingKey(site, id), queryFn: () => BOOKING_CALLS[site].detail(id) });

  let body;
  if (read.isError) {
    const { slug } = problemInfo(read.error);
    if (slug === "not-found") body = <EmptyState title={t("notFound")} body={t("notFoundBody")} />;
    else if (slug === "forbidden") body = <EmptyState title={t("refused")} />;
    else body = <ProblemState error={read.error} onRetry={() => void read.refetch()} />;
  } else if (!read.data) {
    body = <PageSkeleton label={tStates("loading")} rows={4} />;
  } else {
    body = <BookingView site={site} booking={read.data} />;
  }

  return (
    <div className="flex w-full max-w-3xl min-w-0 flex-col gap-5">
      {site === "admin" && (
        <Link href="/board" className="self-start text-sm font-semibold underline-offset-4 hover:underline">
          <span aria-hidden="true">← </span>
          {t("backToBoard")}
        </Link>
      )}
      {body}
    </div>
  );
}

function BookingView({ site, booking }: { site: BookingSite; booking: AnyBookingDetail }) {
  const t = useTranslations("bookingDetail");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const dropOff = useDropOff();
  const [panel, setPanel] = useState<"reschedule" | "cancel" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const staff = isStaffView(booking) ? booking : null;

  const changed = (next: AnyBookingDetail, message: string | null) => {
    queryClient.setQueryData(bookingKey(site, booking.id), next);
    // Home's next visit and the board show this Booking too
    void queryClient.invalidateQueries({ queryKey: site === "club" ? ["club", "home"] : ["board"] });
    setPanel(null);
    setNotice(message);
  };
  const toggle = (which: "reschedule" | "cancel") => {
    setNotice(null);
    setPanel(panel === which ? null : which);
  };

  return (
    <>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="wg-display text-2xl font-bold break-words">{t("title", { code: booking.code })}</h1>
          <Chip size="sm" variant="soft" color={STATUS_COLOR[booking.status]}>
            {t(`status.${booking.status}`)}
          </Chip>
        </div>
        <p className="font-semibold">{dropOff(booking.start, booking.readyAt, "dateTime")}</p>
        <p className="text-sm text-muted">
          {localName(booking.branch.name, locale)}
          {staff && ` · ${t("bayCode", { bay: staff.bay.code })}`}
        </p>
      </header>

      {notice && (
        <p
          role="status"
          className="rounded-[var(--radius)] border border-success/40 bg-success-soft px-4 py-3 text-sm font-semibold text-success-soft-foreground"
        >
          {notice}
        </p>
      )}

      <StateNotice site={site} booking={booking} />

      {site === "club" && booking.status === "confirmed" && (
        <div className="flex items-center gap-4 rounded-[var(--radius)] border border-border bg-surface p-4">
          <CheckInQr bookingId={booking.id} code={booking.code} />
          <p className="text-sm text-muted">{t("qrHint")}</p>
        </div>
      )}

      {(booking.canReschedule || booking.canCancel) && (
        <div className="flex flex-wrap gap-2">
          {booking.canReschedule && (
            <Button variant={panel === "reschedule" ? "primary" : "secondary"} onPress={() => toggle("reschedule")}>
              {t("reschedule")}
            </Button>
          )}
          {booking.canCancel && (
            <Button variant="danger-soft" onPress={() => toggle("cancel")}>
              {t("cancel")}
            </Button>
          )}
        </div>
      )}
      {panel === "reschedule" && (
        <ReschedulePanel site={site} booking={booking} onDone={changed} onClose={() => setPanel(null)} />
      )}
      {panel === "cancel" && (
        <CancelPanel site={site} booking={booking} onDone={changed} onClose={() => setPanel(null)} />
      )}

      <Facts booking={booking} />
      {staff && <StaffFacts booking={staff} />}
    </>
  );
}

function Box({ tone = "plain", children }: { tone?: "plain" | "warning" | "danger"; children: ReactNode }) {
  const border = { plain: "border-border", warning: "border-warning/50", danger: "border-danger/40" }[tone];
  return (
    <div className={`flex flex-col items-start gap-2 rounded-[var(--radius)] border bg-surface p-4 ${border}`}>
      {children}
    </div>
  );
}

// what the Booking's state means for whoever is reading it
function StateNotice({ site, booking }: { site: BookingSite; booking: AnyBookingDetail }) {
  const t = useTranslations("bookingDetail");
  const { status, deposit } = booking;
  if (status === "cancelled") {
    return (
      <Box tone="danger">
        <p className="font-semibold">{t("cancelled")}</p>
        {deposit.outcome && <p className="text-sm text-muted">{t(`outcome.${deposit.outcome}`)}</p>}
      </Box>
    );
  }
  if (status === "released" || status === "no_show" || status === "checked_in") {
    const key = { released: "released", no_show: "noShow", checked_in: "checkedIn" } as const;
    return (
      <Box>
        <p className="text-sm">{t(key[status])}</p>
      </Box>
    );
  }
  if (status === "tentative") {
    return (
      <Box tone="warning">
        <p className="text-sm">{t(site === "club" ? "tentativeClub" : "tentativeStaff")}</p>
        {site === "club" && deposit.checkoutId && (
          <Link href={`/pay/${deposit.checkoutId}`} className={buttonVariants({ variant: "primary", size: "sm" })}>
            {t("payDeposit")}
          </Link>
        )}
      </Box>
    );
  }
  if (site === "club" && booking.cutoff.passed && !booking.canReschedule && !booking.canCancel) {
    return (
      <Box tone="warning">
        <p className="font-semibold">{t("pastCutoffTitle")}</p>
        <p className="text-sm text-muted">{t("pastCutoffBody", { hours: booking.cutoff.hours })}</p>
      </Box>
    );
  }
  return null;
}

const ROW = "flex items-baseline justify-between gap-3";

function Facts({ booking }: { booking: AnyBookingDetail }) {
  const t = useTranslations("bookingDetail");
  const tSizes = useTranslations("club.sizes");
  const locale = useLocale();
  const duration = useDuration();
  const { vehicle, deposit } = booking;
  return (
    <>
      <Section title={t("vehicle")}>
        <p className="break-words">
          <span className="font-semibold">{vehicleName(vehicle)}</span>
          {vehicle.plate && vehicleName(vehicle) !== vehicle.plate && (
            <span className="wg-display text-sm text-muted"> · {vehicle.plate}</span>
          )}
          <span className="text-sm text-muted"> · {tSizes(vehicle.sizeClass)}</span>
        </p>
      </Section>
      <Section title={t("services")}>
        <ul className="flex flex-col gap-2">
          {booking.lines.map((line, i) => (
            <li
              key={line.serviceId ?? i}
              className={`${ROW} rounded-[var(--radius)] border border-border bg-surface p-3`}
            >
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold break-words">{localName(line.name, locale)}</span>
                <span className="text-sm text-muted">{duration(line.durationMin)}</span>
              </span>
              <span className="wg-display shrink-0 font-semibold tabular-nums">{formatRm(line.priceSen, locale)}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">{t("atCheckIn")}</p>
      </Section>
      <Section title={t("deposit")}>
        <p className="text-sm">
          {deposit.requiredSen === 0
            ? t("depositNone")
            : deposit.paidSen >= deposit.requiredSen
              ? t("depositPaid", { amount: formatRm(deposit.paidSen, locale) })
              : deposit.paidSen === 0
                ? t("depositDue", { amount: formatRm(deposit.requiredSen, locale) })
                : t("depositPart", {
                    paid: formatRm(deposit.paidSen, locale),
                    required: formatRm(deposit.requiredSen, locale),
                  })}
        </p>
      </Section>
    </>
  );
}

function StaffFacts({ booking }: { booking: AdminBookingDetail }) {
  const t = useTranslations("bookingDetail");
  const tMethods = useTranslations("dashboard.methods");
  const locale = useLocale();
  const { customer, payments } = booking;
  return (
    <>
      <Section title={t("customer")}>
        <p className="break-words">
          <span className="font-semibold">{customer.name}</span>
          <span className="text-sm text-muted"> · {customer.phone}</span>
        </p>
      </Section>
      <Section title={t("terms")}>
        <p className="text-sm">
          {booking.termsVersion === null ? t("termsAtCheckIn") : t("termsVersion", { version: booking.termsVersion })}
        </p>
      </Section>
      <Section title={t("payments")}>
        {payments.length === 0 ? (
          <p className="text-sm text-muted">{t("noPayments")}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {payments.map((p) => (
              <li key={p.id} className={ROW}>
                <span className="min-w-0">
                  {t(`paymentKind.${p.kind}`)} · {tMethods(p.method)}
                  <span className="block text-xs text-muted">{formatMyt(p.paidAt, locale)}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{formatRm(p.amountSen, locale)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
