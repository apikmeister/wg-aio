"use client";

import { Button, Skeleton } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { PhoneLinks } from "@/components/phone-links";
import { ScreenProblem } from "@/components/problem-state";
import { BOOKING_CALLS, cancelPreviewKey, problemWords } from "@/lib/bookings";
import type { AnyBookingDetail, BookingSite, CancelPreview } from "@/lib/bookings";
import { formatRm } from "@/lib/format";

type Props = {
  site: BookingSite;
  booking: AnyBookingDetail;
  onDone: (next: AnyBookingDetail, notice: null) => void;
  onClose: () => void;
};

// the server says what a cancel now does with the Deposit, and that's shown before anyone confirms
export function CancelPanel({ site, booking, onDone, onClose }: Props) {
  const t = useTranslations("bookingDetail");
  const preview = useQuery({
    queryKey: cancelPreviewKey(site, booking.id),
    queryFn: () => BOOKING_CALLS[site].preview(booking.id),
    refetchOnMount: "always",
  });
  const words = problemWords(site);
  const cancel = useMutation({
    mutationFn: () => BOOKING_CALLS[site].cancel(booking.id),
    onSuccess: (next) => onDone(next, null),
  });

  const keep = (
    <Button variant="secondary" onPress={onClose}>
      {t("keepBooking")}
    </Button>
  );

  let body;
  if (preview.isError) {
    body = <ScreenProblem messages={words} error={preview.error} onRetry={() => void preview.refetch()} />;
  } else if (!preview.data) {
    body = (
      <div role="status" aria-label={t("checkingDeposit")} className="flex flex-col gap-2">
        <Skeleton className="h-4 w-3/4 rounded-md" />
        <Skeleton className="h-9 w-40 rounded-[var(--radius)]" />
      </div>
    );
  } else if (!preview.data.canCancel) {
    body = (
      <>
        <p className="text-sm">
          {site === "club" ? t("pastCutoffBody", { hours: booking.cutoff.hours }) : t("staff.cantCancel")}
        </p>
        <div className="flex flex-wrap gap-2">
          {site === "club" && <PhoneLinks phone={booking.branch.phone} whatsapp={booking.branch.whatsapp} />}
          {keep}
        </div>
      </>
    );
  } else {
    body = (
      <>
        <DepositOutcome preview={preview.data} hours={booking.cutoff.hours} />
        <ScreenProblem messages={words} error={cancel.error} />
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" isPending={cancel.isPending} onPress={() => cancel.mutate()}>
            {t("confirmCancel")}
          </Button>
          {keep}
        </div>
      </>
    );
  }

  return (
    <Panel title={t("cancelTitle")} tone="danger">
      {body}
    </Panel>
  );
}

function DepositOutcome({ preview, hours }: { preview: CancelPreview; hours: number }) {
  const t = useTranslations("bookingDetail");
  const locale = useLocale();
  const text =
    preview.depositOutcome === "refunded"
      ? t("willRefund", { amount: formatRm(preview.refundSen, locale) })
      : preview.depositOutcome === "kept"
        ? t("willKeep", { amount: formatRm(preview.depositPaidSen, locale), hours })
        : t("noDepositPaid");
  return <p className="font-semibold">{text}</p>;
}
