"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { InlineRadios } from "@/components/customer-fields";
import { Panel } from "@/components/jobs/panel";
import { ScreenProblem } from "@/components/problem-state";
import { COUNTER_METHODS, takeDeposit } from "@/lib/bookings";
import type { AdminBookingDetail, CounterMethod, DepositChoice } from "@/lib/bookings";
import { formatMyt } from "@/lib/demo-time";
import { formatRm } from "@/lib/format";

export function CounterMethods({
  value,
  onChange,
}: {
  value: CounterMethod | null;
  onChange: (method: CounterMethod) => void;
}) {
  const t = useTranslations("staffBooking");
  const tMethods = useTranslations("dashboard.methods");
  return (
    <InlineRadios
      label={t("method")}
      values={COUNTER_METHODS}
      name={(m) => tMethods(m)}
      value={value}
      onChange={onChange}
    />
  );
}

// a staff-made Booking held for its Deposit: the link again, or the Deposit taken now
export function DepositDue({
  booking,
  onDone,
}: {
  booking: AdminBookingDetail;
  onDone: (next: AdminBookingDetail, notice: string) => void;
}) {
  const t = useTranslations("bookingDetail");
  const locale = useLocale();
  const [method, setMethod] = useState<CounterMethod | null>(null);
  const amount = formatRm(booking.deposit.requiredSen, locale);
  const settle = useMutation({
    mutationFn: (choice: DepositChoice) => takeDeposit(booking.id, choice),
    onSuccess: (next, choice) =>
      onDone(next, choice.via === "link" ? t("staff.linkResent") : t("staff.depositTaken", { amount })),
  });
  const busy = (via: DepositChoice["via"]) => settle.isPending && settle.variables.via === via;

  return (
    <Panel title={t("status.tentative")} tone="warning">
      <p className="text-sm">
        {t("tentativeStaff")}
        {booking.holdExpiresAt &&
          ` ${t("staff.heldUntil", { time: formatMyt(booking.holdExpiresAt, locale, "time") })}`}
      </p>
      <Button
        variant="secondary"
        size="sm"
        className="self-start"
        isDisabled={settle.isPending}
        isPending={busy("link")}
        onPress={() => settle.mutate({ via: "link" })}
      >
        {t("staff.resend")}
      </Button>
      <CounterMethods value={method} onChange={setMethod} />
      <Button
        variant="primary"
        size="sm"
        className="self-start"
        isDisabled={!method || settle.isPending}
        isPending={busy("counter")}
        onPress={() => method && settle.mutate({ via: "counter", method })}
      >
        {t("staff.takeAtCounter", { amount })}
      </Button>
      <ScreenProblem messages="bookingDetail.staff" error={settle.error} />
    </Panel>
  );
}
