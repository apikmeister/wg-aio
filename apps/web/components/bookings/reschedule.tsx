"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useDropOff } from "@/components/bookings/drop-off";
import { DayPicker } from "@/components/club/booking/pickers";
import { Panel } from "@/components/jobs/panel";
import { ProblemState } from "@/components/problem-state";
import { QuotationProblem } from "@/components/quotation-problem";
import { JustTaken, TimeGrid, TimesSkeleton, useStartChoice } from "@/components/start-times";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { mytDay, shiftDay } from "@/lib/board";
import { BOOKING_CALLS, bookingStartsKey } from "@/lib/bookings";
import type { AnyBookingDetail, BookingSite } from "@/lib/bookings";
import { formatMyt } from "@/lib/demo-time";
import { formatDay } from "@/lib/format";

type Props = {
  site: BookingSite;
  booking: AnyBookingDetail;
  onDone: (next: AnyBookingDetail, notice: string) => void;
  onClose: () => void;
};

// the Demo Clock says what "today" is, so the day picker starts there
export function ReschedulePanel(props: Props) {
  const t = useTranslations("bookingDetail");
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });
  if (clock.data) return <Picker {...props} today={mytDay(clock.data.now)} />;
  return (
    <Panel title={t("rescheduleTitle")} live={false}>
      {clock.isError ? (
        <ProblemState error={clock.error} onRetry={() => void clock.refetch()} />
      ) : (
        <TimesSkeleton label={t("loadingTimes")} />
      )}
    </Panel>
  );
}

function Picker({ site, booking, today, onDone, onClose }: Props & { today: string }) {
  const t = useTranslations("bookingDetail");
  const locale = useLocale();
  const dropOff = useDropOff();
  const booked = mytDay(booking.start);
  const first = booked < today ? today : booked;
  const [date, setDate] = useState(first);
  const [weekStart, setWeekStart] = useState(first <= shiftDay(today, 6) ? today : first);

  const startsKey = bookingStartsKey(site, booking.id);
  const starts = useQuery({
    queryKey: [...startsKey, date],
    queryFn: () => BOOKING_CALLS[site].starts(booking.id, date),
  });
  const { start, setStart, chosen, onRefused } = useStartChoice(starts.data?.starts, startsKey);

  const move = useMutation({
    mutationFn: () => BOOKING_CALLS[site].reschedule(booking.id, chosen!.start),
    onSuccess: (next) => onDone(next, t("moved", { start: formatMyt(next.start, locale) })),
    onError: onRefused,
  });

  const goTo = (day: string) => {
    setDate(day);
    setStart(null);
    if (day < weekStart || day > shiftDay(weekStart, 6)) setWeekStart(day);
  };
  const problem = move.isError ? problemInfo(move.error) : null;

  return (
    <Panel title={t("rescheduleTitle")} body={t("rescheduleLead")} live={false}>
      <DayPicker today={today} weekStart={weekStart} value={date} onChange={goTo} onWeek={setWeekStart} />
      {starts.isError ? (
        <QuotationProblem words="bookingDetail.problems" error={starts.error} onRetry={() => void starts.refetch()} />
      ) : !starts.data ? (
        <TimesSkeleton label={t("loadingTimes")} />
      ) : starts.data.starts.length === 0 ? (
        <p className="text-sm font-semibold">{t("noTimes", { day: formatDay(date, locale) })}</p>
      ) : (
        <TimeGrid label={t("time")} availability={starts.data} value={start} onChange={setStart} />
      )}
      {chosen && <p className="text-sm font-semibold">{dropOff(chosen.start, chosen.readyAt, "time")}</p>}
      {problem?.slug === "just-taken" ? (
        <JustTaken
          title={t("justTaken")}
          nextLabel={t("nextFree")}
          starts={problem.nextStarts ?? []}
          onPick={(iso) => {
            move.reset();
            goTo(mytDay(iso));
            setStart(iso);
          }}
        />
      ) : (
        move.isError && <QuotationProblem words="bookingDetail.problems" error={move.error} />
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" isDisabled={!chosen} isPending={move.isPending} onPress={() => move.mutate()}>
          {chosen ? t("moveTo", { time: formatMyt(chosen.start, locale, "time") }) : t("move")}
        </Button>
        <Button variant="secondary" onPress={onClose}>
          {t("keepTime")}
        </Button>
      </div>
    </Panel>
  );
}
