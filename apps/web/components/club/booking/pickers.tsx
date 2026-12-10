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
import { choiceCard } from "@/components/club/parts";
import { VehicleLine } from "@/components/vehicle-line";
import { shiftDay } from "@/lib/board";
import { localName } from "@/lib/club";
import type { Availability, BookableService, ClubBranch, GarageVehicle, OwnedVehicle } from "@/lib/club";
import { formatDay, formatPercent, formatRm, intlLocale } from "@/lib/format";
import { useDuration } from "@/lib/labels";

type PickableVehicle = {
  id: string;
  plate: string | null;
  make?: string | null;
  model?: string | null;
  sizeClass?: OwnedVehicle["sizeClass"] | undefined;
  ownership?: GarageVehicle["ownership"];
};

// a Member's Garage, or the Vehicles staff found for a Customer; a held plate can't be picked yet
export function VehiclePicker({
  label,
  vehicles,
  value,
  onChange,
  showSize = false,
  other,
}: {
  label: string;
  vehicles: PickableVehicle[];
  value: string | null;
  onChange: (id: string) => void;
  showSize?: boolean;
  // one more choice after the Vehicles, such as a car not in the Garage yet
  other?: { value: string; label: string };
}) {
  const t = useTranslations("club");
  return (
    <RadioGroup aria-label={label} value={value} onChange={onChange} className="flex flex-col gap-2">
      {vehicles.map((v) => (
        <Radio key={v.id} value={v.id} isDisabled={v.ownership === "held"} className={choiceCard}>
          <Radio.Content>
            <Radio.Control>
              <Radio.Indicator />
            </Radio.Control>
            <Label className="min-w-0">
              <VehicleLine vehicle={showSize ? v : { ...v, sizeClass: undefined }} />
            </Label>
          </Radio.Content>
          {v.ownership === "held" && <Description className="ps-7">{t("garage.held")}</Description>}
        </Radio>
      ))}
      {other && (
        <Radio value={other.value} className={choiceCard}>
          <Radio.Content>
            <Radio.Control>
              <Radio.Indicator />
            </Radio.Control>
            <Label className="min-w-0 font-semibold">{other.label}</Label>
          </Radio.Content>
        </Radio>
      )}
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
        <Radio key={b.id} value={b.id} className={choiceCard}>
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
        <Checkbox key={s.id} value={s.code} className={choiceCard}>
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
    new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", day: "numeric", timeZone: "UTC" })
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

// a label on the left, its amount on the right
export const row = "flex items-baseline justify-between gap-3";

// holdNote: the hold in staff words, where the Customer isn't the reader
export function Totals({ availability, holdNote }: { availability: Availability; holdNote?: string }) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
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
        <p className="text-xs text-muted">{holdNote ?? t("hold", { minutes: availability.holdMinutes })}</p>
      )}
    </dl>
  );
}
