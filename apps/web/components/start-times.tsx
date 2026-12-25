"use client";

import { useState } from "react";
import { Alert, Button, Skeleton, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useDropOff } from "@/components/bookings/drop-off";
import { ProblemAlert, ScreenProblem } from "@/components/problem-state";
import { problemInfo } from "@/lib/api/browser";
import { mytDay, shiftDay } from "@/lib/board";
import type { Availability } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatDay, intlLocale } from "@/lib/format";

type Start = Availability["starts"][number];

const SLOT_MS = 30 * 60_000;

// every half hour the Branch is open, greyed out unless the server offered it
function timeGrid({ hours, starts }: Pick<Availability, "starts" | "hours">) {
  const offered = new Map(starts.map((s) => [Date.parse(s.start), s]));
  const times = new Set(offered.keys());
  if (hours) {
    const close = Date.parse(hours.closesAt);
    for (let at = Math.ceil(Date.parse(hours.opensAt) / SLOT_MS) * SLOT_MS; at < close; at += SLOT_MS) times.add(at);
  }
  return [...times].sort((a, b) => a - b).map((at) => ({ at, offered: offered.get(at) }));
}

export function TimeGrid({
  label,
  availability,
  value,
  onChange,
}: {
  label: string;
  availability: Pick<Availability, "starts" | "hours">;
  value: string | null;
  onChange: (start: string) => void;
}) {
  const t = useTranslations("times");
  const locale = useLocale();
  const grid = timeGrid(availability);
  const selected = grid.find((g) => g.offered && value && Date.parse(value) === g.at);
  const weekday = new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "Asia/Kuala_Lumpur" });
  // a car that can't be finished the same day stays over; say so before it's picked, not after
  const readyDay = (s: Start | undefined) =>
    s && mytDay(s.readyAt) !== mytDay(s.start) ? weekday.format(new Date(s.readyAt)) : null;
  const anyOvernight = grid.some((g) => readyDay(g.offered));
  return (
    <>
      <ToggleButtonGroup
        aria-label={label}
        selectionMode="single"
        isDetached
        fullWidth
        className="grid grid-cols-4 gap-2"
        selectedKeys={selected ? [String(selected.at)] : []}
        onSelectionChange={(keys) => {
          const [picked] = keys;
          const slot = grid.find((g) => String(g.at) === picked);
          if (slot?.offered) onChange(slot.offered.start);
        }}
      >
        {grid.map((g) => (
          <ToggleButton
            key={g.at}
            id={String(g.at)}
            isDisabled={!g.offered}
            // spelled out, so the time and its ready day aren't read as one word
            {...(readyDay(g.offered)
              ? {
                  "aria-label": `${formatMyt(new Date(g.at).toISOString(), locale, "time")} ${t("readyOn", { day: readyDay(g.offered)! })}`,
                }
              : {})}
            className="h-auto min-h-9 min-w-0 flex-col gap-0 py-1 whitespace-normal tabular-nums data-[disabled=true]:line-through"
          >
            {formatMyt(new Date(g.at).toISOString(), locale, "time")}
            {readyDay(g.offered) && (
              <span className="text-xs font-normal">{t("readyOn", { day: readyDay(g.offered)! })}</span>
            )}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {anyOvernight && <p className="text-sm text-muted">{t("overnight")}</p>}
    </>
  );
}

export function TimesSkeleton({ label }: { label?: string }) {
  const t = useTranslations("times");
  return (
    <div role="status" aria-label={label ?? t("loading")} className="grid grid-cols-4 gap-2">
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} className="h-9 rounded-[var(--radius)]" />
      ))}
    </div>
  );
}

const TAKEN = ["just-taken", "start-not-offered"];

// the picked start, only while the server still offers it; a refusal that it's gone drops it and asks again
export function useStartChoice(starts: Start[] | undefined, startsKey: QueryKey) {
  const queryClient = useQueryClient();
  const [start, setStart] = useState<string | null>(null);
  const chosen = starts?.find((s) => start && Date.parse(s.start) === Date.parse(start));
  // picked, but a fresh list from the server no longer has it
  const gone = !!start && !!starts && !chosen;
  const onRefused = (error: unknown) => {
    if (!TAKEN.includes(problemInfo(error).slug)) return;
    setStart(null);
    void queryClient.invalidateQueries({ queryKey: startsKey });
  };
  return { start, setStart, chosen, gone, onRefused };
}

// the day being looked at, and the week of days the picker shows around it
export function useDayNav(today: string, first = today) {
  const [date, setDate] = useState(first);
  const [weekStart, setWeekStart] = useState(first <= shiftDay(today, 6) ? today : first);
  const goTo = (day: string) => {
    setDate(day);
    if (day < weekStart || day > shiftDay(weekStart, 6)) setWeekStart(day);
  };
  return { date, weekStart, setWeekStart, goTo };
}

export function NoTimes({ date, onDay }: { date: string; onDay: (day: string) => void }) {
  const t = useTranslations("times");
  const locale = useLocale();
  const next = shiftDay(date, 1);
  return (
    <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-dashed border-border p-4">
      <p className="font-semibold">{t("none", { day: formatDay(date, locale) })}</p>
      <Button variant="secondary" size="sm" onPress={() => onDay(next)}>
        {t("tryDay", { day: formatDay(next, locale) })}
      </Button>
    </div>
  );
}

// when to drop off for the picked start, or that it went while the list refreshed
export function PickedStart({ chosen, gone }: { chosen: Start | undefined; gone: boolean }) {
  const t = useTranslations("times");
  const dropOff = useDropOff();
  if (chosen) return <p className="text-sm font-semibold">{dropOff(chosen.start, chosen.readyAt, "time")}</p>;
  if (!gone) return null;
  return (
    <Alert status="warning" role="alert">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{t("gone")}</Alert.Title>
      </Alert.Content>
    </Alert>
  );
}

// a refused booking or move: the next free times when it was just taken, else the screen's own words
export function StartProblem({
  error,
  messages,
  onPick,
}: {
  error: unknown;
  messages: string;
  onPick: (start: string) => void;
}) {
  const t = useTranslations("times");
  const problem = problemInfo(error);
  if (problem.slug === "just-taken") return <JustTaken starts={problem.nextStarts ?? []} onPick={onPick} />;
  if (problem.slug === "start-not-offered") return <ProblemAlert problem={problem} text={t("notOffered")} />;
  return <ScreenProblem error={error} messages={messages} />;
}

// the time went to someone else first; the server's next free starts are offered instead
function JustTaken({ starts, onPick }: { starts: string[]; onPick: (start: string) => void }) {
  const t = useTranslations("times");
  const locale = useLocale();
  return (
    <Alert status="warning" role="alert">
      <Alert.Indicator />
      <Alert.Content className="flex flex-col items-start gap-2">
        <Alert.Title>{t("justTaken")}</Alert.Title>
        {starts.length > 0 && (
          <>
            <Alert.Description>{t("nextFree")}</Alert.Description>
            <div className="flex flex-wrap gap-2">
              {starts.map((iso) => (
                <Button key={iso} variant="secondary" size="sm" onPress={() => onPick(iso)}>
                  {formatMyt(iso, locale)}
                </Button>
              ))}
            </div>
          </>
        )}
      </Alert.Content>
    </Alert>
  );
}
