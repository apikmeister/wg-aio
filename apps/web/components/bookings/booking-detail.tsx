"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Button, Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { CancelPanel } from "@/components/bookings/cancel";
import { DepositDue } from "@/components/bookings/deposit-due";
import { useDropOff } from "@/components/bookings/drop-off";
import { ReschedulePanel } from "@/components/bookings/reschedule";
import { row } from "@/components/club/booking/pickers";
import { CheckInQr } from "@/components/club/check-in-qr";
import { LostLink } from "@/components/club/lost-link";
import { Section } from "@/components/club/parts";
import { Panel } from "@/components/jobs/panel";
import { PhoneLinks } from "@/components/phone-links";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { NamePhone, VehicleLine } from "@/components/vehicle-line";
import { problemInfo } from "@/lib/api/browser";
import { checkInPath } from "@/lib/board";
import { BOOKING_CALLS, bookingKey, isStaffView } from "@/lib/bookings";
import type { AdminBookingDetail, AnyBookingDetail, BookingSite } from "@/lib/bookings";
import { HOME_KEY, localName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatPercent, formatRm } from "@/lib/format";
import { useDuration } from "@/lib/labels";
import { StatusTag } from "@/components/board/status";

type Status = AnyBookingDetail["status"];
type Changed = (next: AnyBookingDetail, notice: string | null) => void;

const STATUS_COLOR: Record<Status, "accent" | "danger" | "default" | "success" | "warning"> = {
  tentative: "warning",
  confirmed: "success",
  checked_in: "accent",
  cancelled: "danger",
  no_show: "danger",
  released: "default",
};

// `booked` is set when the Member arrives straight from booking it
export function BookingDetailScreen({ site, id, booked = false }: { site: BookingSite; id: string; booked?: boolean }) {
  const t = useTranslations("bookingDetail");
  const tStates = useTranslations("states");
  const read = useQuery({ queryKey: bookingKey(site, id), queryFn: () => BOOKING_CALLS[site].detail(id) });
  // still shown after the flag leaves the address
  const [justBooked] = useState(booked);

  let body;
  if (read.isError) {
    const { slug } = problemInfo(read.error);
    const lost = { title: t("notFound"), body: t("notFoundBody") };
    if (slug === "not-found" && site === "club") {
      body = <LostLink {...lost} to={{ href: "/", label: t("backHome") }} />;
    } else if (slug === "not-found") body = <EmptyState {...lost} />;
    else if (slug === "forbidden") body = <EmptyState title={t("refused")} />;
    else body = <ProblemState error={read.error} onRetry={() => void read.refetch()} />;
  } else if (!read.data) {
    body = <PageSkeleton label={tStates("loading")} rows={4} />;
  } else {
    body = <BookingView site={site} booking={read.data} booked={justBooked} />;
  }

  return (
    <div className="flex w-full max-w-3xl min-w-0 flex-col gap-5">
      {site === "admin" && <BackLink href="/board">{t("backToBoard")}</BackLink>}
      {booked && <DropBookedFlag />}
      {body}
    </div>
  );
}

// so a reload doesn't say Booked again
function DropBookedFlag() {
  const router = useRouter();
  const path = usePathname();
  useEffect(() => router.replace(path), [router, path]);
  return null;
}

function BookingView({ site, booking, booked }: { site: BookingSite; booking: AnyBookingDetail; booked: boolean }) {
  const t = useTranslations("bookingDetail");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const dropOff = useDropOff();
  const [panel, setPanel] = useState<"reschedule" | "cancel" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const staff = isStaffView(booking) ? booking : null;
  const statusName = t(completed(booking) ? "completed" : `status.${booking.status}`);
  const checkIn = staff?.canCheckIn
    ? checkInPath({ branchId: staff.branch.id, plate: staff.vehicle.plate, phone: staff.customer.phone })
    : null;

  const changed: Changed = (next, message) => {
    queryClient.setQueryData(bookingKey(site, booking.id), next);
    // Home's next visit and the board show this Booking too
    void queryClient.invalidateQueries({ queryKey: site === "club" ? HOME_KEY : ["board"] });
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
          {/* staff see the board's colours, so a status looks the same on both */}
          {staff ? (
            <StatusTag status={booking.status}>{statusName}</StatusTag>
          ) : (
            <Chip size="sm" variant="soft" color={completed(booking) ? "success" : STATUS_COLOR[booking.status]}>
              {statusName}
            </Chip>
          )}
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

      {booked && !notice && booking.status === "confirmed" && (
        <Panel title={t("booked")} body={t("bookedBody")} tone="good" />
      )}

      <StateNotice site={site} booking={booking} onDone={changed} />

      {site === "club" && booking.status === "confirmed" && (
        <div className="flex items-center gap-4 rounded-[var(--radius)] border border-border bg-surface p-4">
          <CheckInQr bookingId={booking.id} code={booking.code} />
          <p className="text-sm text-muted">{t("qrHint")}</p>
        </div>
      )}

      {(checkIn || booking.canReschedule || booking.canCancel) && (
        <div className="flex flex-wrap gap-2">
          {checkIn && (
            // a full page load, as every way into Check-in is
            <a href={checkIn} className={buttonVariants({ variant: "primary" })}>
              {t("checkIn")}
            </a>
          )}
          {booking.canReschedule && (
            <Button
              variant="secondary"
              aria-expanded={panel === "reschedule"}
              className="aria-expanded:bg-foreground aria-expanded:text-background"
              onPress={() => toggle("reschedule")}
            >
              {t("reschedule")}
            </Button>
          )}
          {booking.canCancel && (
            <Button
              variant="ghost"
              aria-expanded={panel === "cancel"}
              className="text-danger"
              onPress={() => toggle("cancel")}
            >
              {t("cancel")}
            </Button>
          )}
        </div>
      )}
      {panel && (
        <Opened key={panel}>
          {panel === "reschedule" ? (
            <ReschedulePanel site={site} booking={booking} onDone={changed} onClose={() => setPanel(null)} />
          ) : (
            <CancelPanel site={site} booking={booking} onDone={changed} onClose={() => setPanel(null)} />
          )}
        </Opened>
      )}

      <Facts booking={booking} />
      {staff && <StaffFacts booking={staff} />}
    </>
  );
}

// brings what a button just opened up into view, clear of the tab bar
function Opened({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "start" });
    box.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={box} tabIndex={-1} className="scroll-mt-4 outline-none">
      {children}
    </div>
  );
}

// checked in once, and the car has since gone home
const completed = (booking: AnyBookingDetail) => booking.status === "checked_in" && booking.jobStep === "collected";

// what the Booking's state means for whoever is reading it
function StateNotice({ site, booking, onDone }: { site: BookingSite; booking: AnyBookingDetail; onDone: Changed }) {
  const t = useTranslations("bookingDetail");
  const { status, deposit } = booking;
  const statusTitle = t(`status.${status}`);
  if (status === "cancelled") {
    return (
      <Panel
        title={t("cancelled")}
        body={deposit.outcome ? t(`outcome.${deposit.outcome}`) : undefined}
        tone="danger"
      />
    );
  }
  if (status === "checked_in") {
    const club = site === "club";
    const done = completed(booking);
    return (
      <Panel
        title={done ? t("completed") : statusTitle}
        body={t(done ? "completedBody" : club ? "checkedInClub" : "checkedIn")}
      >
        {booking.jobId && (
          <Link
            href={`/jobs/${booking.jobId}`}
            className={buttonVariants({
              variant: done ? "secondary" : "primary",
              size: "sm",
              className: "self-start",
            })}
          >
            {t(done ? "seeJob" : club ? "followJob" : "openJob")}
          </Link>
        )}
      </Panel>
    );
  }
  if (status === "released" || status === "no_show") {
    const key = { released: "released", no_show: "noShow" } as const;
    return <Panel title={statusTitle} body={t(key[status])} />;
  }
  if (status === "tentative") {
    if (isStaffView(booking)) return <DepositDue booking={booking} onDone={onDone} />;
    return (
      <Panel title={statusTitle} body={t("tentativeClub")} tone="warning">
        {deposit.checkoutId && (
          <Link
            href={`/pay/${deposit.checkoutId}`}
            className={buttonVariants({ variant: "primary", size: "sm", className: "self-start" })}
          >
            {t("payDeposit")}
          </Link>
        )}
      </Panel>
    );
  }
  if (site === "club" && booking.cutoff.passed && !booking.canReschedule && !booking.canCancel) {
    return (
      <Panel title={t("pastCutoffTitle")} body={t("pastCutoffBody", { hours: booking.cutoff.hours })} tone="warning">
        <div className="flex flex-wrap gap-2">
          <PhoneLinks phone={booking.branch.phone} whatsapp={booking.branch.whatsapp} />
        </div>
      </Panel>
    );
  }
  return null;
}

function Facts({ booking }: { booking: AnyBookingDetail }) {
  const t = useTranslations("bookingDetail");
  const locale = useLocale();
  const duration = useDuration();
  const { deposit, estimate } = booking;
  // after check-in the Job's bill has the real figures
  const ahead = booking.status === "tentative" || booking.status === "confirmed";
  const amounts: [label: string, sen: number][] = [
    ...(estimate.tierDiscountPct > 0
      ? ([
          [t("servicesTotal"), estimate.totalSen],
          [
            t("tierDiscount", { pct: formatPercent(estimate.tierDiscountPct, locale) }),
            estimate.estimatedTotalSen - estimate.totalSen,
          ],
        ] as [string, number][])
      : []),
    [t("estimated"), estimate.estimatedTotalSen],
    ...(deposit.paidSen > 0
      ? ([
          [t("depositPaidLabel"), -deposit.paidSen],
          [t("balance"), Math.max(0, estimate.estimatedTotalSen - deposit.paidSen)],
        ] as [string, number][])
      : []),
  ];
  return (
    <>
      <Section title={t("vehicle")}>
        <p>
          <VehicleLine vehicle={booking.vehicle} />
        </p>
      </Section>
      <Section title={t("services")}>
        <ul className="flex flex-col gap-2">
          {booking.lines.map((line, i) => (
            <li
              key={line.serviceId ?? i}
              className={`${row} rounded-[var(--radius)] border border-border bg-surface p-3`}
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
      {ahead && (
        <Section title={t("total")}>
          <dl className="flex flex-col gap-2 text-sm">
            {amounts.map(([label, sen], i) => (
              <div
                key={label}
                className={`${row} ${i === amounts.length - 1 ? "border-t border-separator pt-2 font-semibold" : ""}`}
              >
                <dt>{label}</dt>
                <dd className="tabular-nums">{formatRm(sen, locale)}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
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
        <NamePhone name={customer.name} phone={customer.phone} customerId={customer.id} />
        <div className="flex flex-wrap gap-2">
          <PhoneLinks phone={customer.phone} numberShown />
        </div>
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
              <li key={p.id} className={row}>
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
