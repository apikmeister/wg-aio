"use client";

import {
  Button,
  Checkbox,
  CheckboxGroup,
  Chip,
  Description,
  Label,
  Radio,
  RadioGroup,
  ToggleButton,
  ToggleButtonGroup,
} from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { shiftDay } from "@/lib/board";
import { carName, isOwned, localName } from "@/lib/club";
import type { Availability, BookableService, ClubBranch, GarageVehicle } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatDay, formatPercent, formatRm } from "@/lib/format";
import { INTL_LOCALE } from "@/lib/locale";

export function VehiclePicker({
  vehicles,
  value,
  onChange,
}: {
  vehicles: GarageVehicle[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  const t = useTranslations("club");
  return (
    <RadioGroup aria-label={t("booking.vehicle")} value={value} onChange={onChange} className="flex flex-col gap-2">
      {vehicles.map((v) => (
        <Radio
          key={v.id}
          value={v.id}
          isDisabled={!isOwned(v)}
          className="rounded-[var(--radius)] border border-border bg-surface p-3 data-[selected=true]:border-accent"
        >
          <Radio.Content>
            <Radio.Control>
              <Radio.Indicator />
            </Radio.Control>
            <Label className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              {isOwned(v) ? (
                <>
                  <span className="font-semibold break-words">{carName(v)}</span>
                  {v.plate && <span className="wg-display text-sm text-muted">{v.plate}</span>}
                </>
              ) : (
                <span className="wg-display font-semibold">{v.plate ?? t("garage.noPlate")}</span>
              )}
            </Label>
          </Radio.Content>
          {!isOwned(v) && <Description className="ps-7">{t("garage.held")}</Description>}
        </Radio>
      ))}
    </RadioGroup>
  );
}

export function BranchPicker({
  branches,
  value,
  onChange,
}: {
  branches: ClubBranch[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  return (
    <RadioGroup aria-label={t("branch")} value={value} onChange={onChange} className="flex flex-col gap-2">
      {branches.map((b) => (
        <Radio
          key={b.id}
          value={b.id}
          className="rounded-[var(--radius)] border border-border bg-surface p-3 data-[selected=true]:border-accent"
        >
          <Radio.Content>
            <Radio.Control>
              <Radio.Indicator />
            </Radio.Control>
            <Label className="font-semibold">{localName(b.name, locale)}</Label>
          </Radio.Content>
          <Description className="ps-7">{t(b.appointmentRecommended ? "appointment" : "walkIns")}</Description>
        </Radio>
      ))}
    </RadioGroup>
  );
}

function useDuration() {
  const t = useTranslations("club.booking");
  return (total: number) => {
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    if (!hours) return t("durationM", { minutes });
    return minutes ? t("durationHM", { hours, minutes }) : t("durationH", { hours });
  };
}

export function ServicePicker({
  services,
  value,
  onChange,
}: {
  services: BookableService[];
  value: string[];
  onChange: (codes: string[]) => void;
}) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  const duration = useDuration();
  return (
    <CheckboxGroup aria-label={t("services")} value={value} onChange={onChange} className="flex flex-col gap-2">
      {services.map((s) => (
        <Checkbox
          key={s.id}
          value={s.code}
          className="w-full rounded-[var(--radius)] border border-border bg-surface p-3 data-[selected=true]:border-accent"
        >
          <div className="flex w-full items-start justify-between gap-3">
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label className="font-semibold break-words">{localName(s.name, locale)}</Label>
            </Checkbox.Content>
            <span className="wg-display shrink-0 font-semibold tabular-nums">{formatRm(s.priceSen, locale)}</span>
          </div>
          <Description className="flex items-center gap-2 ps-7">
            {duration(s.durationMin)}
            {s.isAddOn && (
              <Chip size="sm" variant="soft">
                {t("addOn")}
              </Chip>
            )}
          </Description>
        </Checkbox>
      ))}
    </CheckboxGroup>
  );
}

const WEEK = 7;
// the booking window runs 30 days ahead; the server holds the real rule
const WINDOW_DAYS = 30;

export function DayPicker({
  today,
  weekStart,
  value,
  onChange,
  onWeek,
}: {
  today: string;
  weekStart: string;
  value: string;
  onChange: (day: string) => void;
  onWeek: (start: string) => void;
}) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  const days = Array.from({ length: WEEK }, (_, i) => shiftDay(weekStart, i));
  const last = shiftDay(today, WINDOW_DAYS);
  const dayParts = (day: string) =>
    new Intl.DateTimeFormat(INTL_LOCALE[locale] ?? "en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" })
      .formatToParts(new Date(`${day}T00:00:00Z`))
      .reduce<Record<string, string>>((acc, p) => ({ ...acc, [p.type]: p.value }), {});

  return (
    <div className="flex flex-col gap-2">
      <ToggleButtonGroup
        aria-label={t("day")}
        selectionMode="single"
        disallowEmptySelection
        isDetached
        fullWidth
        className="grid grid-cols-7 gap-1"
        selectedKeys={[value]}
        onSelectionChange={(keys) => {
          const [picked] = keys;
          if (typeof picked === "string") onChange(picked);
        }}
      >
        {days.map((day) => {
          const parts = dayParts(day);
          return (
            <ToggleButton
              key={day}
              id={day}
              isDisabled={day > last}
              aria-label={formatDay(day, locale)}
              className="h-auto min-w-0 flex-col gap-0 px-0 py-2"
            >
              <span className="text-[11px] text-muted">{parts.weekday}</span>
              <span className="wg-display text-base font-bold">{parts.day}</span>
            </ToggleButton>
          );
        })}
      </ToggleButtonGroup>
      <div className="flex justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          isDisabled={weekStart <= today}
          onPress={() => onWeek(shiftDay(weekStart, -WEEK) < today ? today : shiftDay(weekStart, -WEEK))}
        >
          {t("earlier")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          isDisabled={shiftDay(weekStart, WEEK) > last}
          onPress={() => onWeek(shiftDay(weekStart, WEEK))}
        >
          {t("later")}
        </Button>
      </div>
    </div>
  );
}

const SLOT_MS = 30 * 60_000;

// every half hour from the first offered start to the last, so the gaps show greyed out
function timeGrid(starts: Availability["starts"]) {
  const offered = new Map(starts.map((s) => [Date.parse(s.start), s]));
  const times = [...offered.keys()].sort((a, b) => a - b);
  if (times.length === 0) return [];
  const grid = [];
  for (let at = times[0]!; at <= times.at(-1)!; at += SLOT_MS) grid.push({ at, offered: offered.get(at) });
  return grid;
}

export function TimeGrid({
  starts,
  value,
  onChange,
}: {
  starts: Availability["starts"];
  value: string | null;
  onChange: (start: string) => void;
}) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  const grid = timeGrid(starts);
  const selected = grid.find((g) => g.offered && value && Date.parse(value) === g.at);
  return (
    <ToggleButtonGroup
      aria-label={t("time")}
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
          className="min-w-0 tabular-nums data-[disabled=true]:line-through"
        >
          {formatMyt(new Date(g.at).toISOString(), locale, "time")}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

export function Totals({ availability }: { availability: Availability }) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  const row = "flex items-baseline justify-between gap-3";
  return (
    <dl className="flex flex-col gap-2 text-sm">
      <div className={row}>
        <dt className="text-muted">{t("servicesTotal")}</dt>
        <dd className="tabular-nums">{formatRm(availability.totalSen, locale)}</dd>
      </div>
      {availability.tierDiscountPct > 0 && (
        <div className={row}>
          <dt className="text-muted">{t("tierDiscount")}</dt>
          <dd className="tabular-nums">{formatPercent(availability.tierDiscountPct, locale)}</dd>
        </div>
      )}
      <div className={`${row} border-t border-separator pt-2`}>
        <dt className="font-semibold">{t("estimated")}</dt>
        <dd className="wg-display text-lg font-bold tabular-nums">
          {formatRm(availability.estimatedTotalSen, locale)}
        </dd>
      </div>
      <div className={row}>
        <dt className="font-semibold">{t("deposit")}</dt>
        <dd className="font-semibold tabular-nums">
          {availability.depositSen > 0 ? formatRm(availability.depositSen, locale) : t("noDeposit")}
        </dd>
      </div>
      <p className="text-xs text-muted">{t("atCheckIn")}</p>
      {availability.depositSen > 0 && (
        <p className="text-xs text-muted">{t("hold", { minutes: availability.holdMinutes })}</p>
      )}
    </dl>
  );
}
