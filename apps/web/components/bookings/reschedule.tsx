"use client";

import { Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { DayPicker } from "@/components/club/booking/pickers";
import { Panel } from "@/components/jobs/panel";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import {
  NoTimes,
  PickedStart,
  StartProblem,
  TimeGrid,
  TimesSkeleton,
  useDayNav,
  useStartChoice,
} from "@/components/start-times";
import { api, dataOrThrow } from "@/lib/api/browser";
import { mytDay } from "@/lib/board";
import { BOOKING_CALLS, bookingStartsKey, problemWords } from "@/lib/bookings";
import type { AnyBookingDetail, BookingSite } from "@/lib/bookings";
import { formatMyt } from "@/lib/demo-time";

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
      {clock.isError ? <ProblemState error={clock.error} onRetry={() => void clock.refetch()} /> : <TimesSkeleton />}
    </Panel>
  );
}

function Picker({ site, booking, today, onDone, onClose }: Props & { today: string }) {
  const t = useTranslations("bookingDetail");
  const tTimes = useTranslations("times");
  const locale = useLocale();
  const booked = mytDay(booking.start);
  const { date, weekStart, setWeekStart, goTo } = useDayNav(today, booked < today ? today : booked);
  const words = problemWords(site);

  const startsKey = bookingStartsKey(site, booking.id);
  const starts = useQuery({
    queryKey: [...startsKey, date],
    queryFn: () => BOOKING_CALLS[site].starts(booking.id, date),
  });
  const { start, setStart, chosen, gone, onRefused } = useStartChoice(starts.data?.starts, startsKey);

  const move = useMutation({
    mutationFn: () => BOOKING_CALLS[site].reschedule(booking.id, chosen!.start),
    onSuccess: (next) => onDone(next, t("moved", { start: formatMyt(next.start, locale) })),
    onError: onRefused,
  });
  const pickDay = (day: string) => {
    goTo(day);
    setStart(null);
  };

  return (
    <Panel title={t("rescheduleTitle")} body={t("rescheduleLead")} live={false}>
      <DayPicker today={today} weekStart={weekStart} value={date} onChange={pickDay} onWeek={setWeekStart} />
      {starts.isError ? (
        <ScreenProblem messages={words} error={starts.error} onRetry={() => void starts.refetch()} />
      ) : !starts.data ? (
        <TimesSkeleton />
      ) : starts.data.starts.length === 0 ? (
        <NoTimes date={date} onDay={pickDay} />
      ) : (
        <TimeGrid label={tTimes("time")} availability={starts.data} value={start} onChange={setStart} />
      )}
      <PickedStart chosen={chosen} gone={gone} />
      {move.isError && (
        <StartProblem
          error={move.error}
          messages={words}
          onPick={(iso) => {
            move.reset();
            pickDay(mytDay(iso));
            setStart(iso);
          }}
        />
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
