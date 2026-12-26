"use client";

import { Fragment, useId } from "react";
import type { MouseEvent, ReactNode } from "react";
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

// a radio group stays quiet when its picked card is tapped again
function tappedCurrent(e: MouseEvent, value: string | null) {
  const card = e.target instanceof Element ? e.target.closest(".wg-choice") : null;
  return value !== null && card?.querySelector("input")?.value === value;
}

// a Member's Garage, or the Vehicles staff found for a Customer; a held plate can't be picked yet
export function VehiclePicker({
  label,
  vehicles,
  value,
  onChange,
  onRepick,
  showSize = false,
  other,
}: {
  label: string;
  vehicles: PickableVehicle[];
  value: string | null;
  onChange: (id: string) => void;
  onRepick?: () => void;
  showSize?: boolean;
  other?: { value: string; label: string };
}) {
  const t = useTranslations("club");
  return (
    <div className="contents" onClickCapture={(e) => onRepick && tappedCurrent(e, value) && onRepick()}>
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
    </div>
  );
}

export function BranchPicker({
  branches,
  value,
  onChange,
  onRepick,
}: {
  branches: ClubBranch[];
  value: string | null;
  onChange: (id: string) => void;
  onRepick?: () => void;
}) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  return (
    <div className="contents" onClickCapture={(e) => onRepick && tappedCurrent(e, value) && onRepick()}>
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
    </div>
  );
}

type PickerService = Pick<BookableService, "id" | "code" | "name" | "priceSen" | "durationMin" | "isAddOn">;

export function ServicePicker({
  services,
  value,
  onChange,
}: {
  services: PickerService[];
  value: string[];
  onChange: (codes: string[]) => void;
}) {
  const t = useTranslations("club.booking");
  return (
    <CheckboxGroup aria-label={t("services")} value={value} onChange={onChange} className="flex flex-col gap-2">
      {services.map((s) => (
        <ServiceChoice key={s.id} service={s} />
      ))}
    </CheckboxGroup>
  );
}

function ServiceChoice({ service: s }: { service: PickerService }) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  const duration = useDuration();
  return (
    <Checkbox value={s.code} className={choiceCard}>
      <div className="flex w-full items-start justify-between gap-3">
        <Checkbox.Content className="items-start">
          <Checkbox.Control className="mt-0.5">
            <Checkbox.Indicator />
          </Checkbox.Control>
          <Label className="font-semibold break-words">{localName(s.name, locale)}</Label>
        </Checkbox.Content>
        <span className="wg-display shrink-0 leading-5 font-semibold tabular-nums">{formatRm(s.priceSen, locale)}</span>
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
  );
}

type AddOnSet = { goesWith: BookableService[]; addOns: BookableService[] };
type ServiceGroup = { group: BookableService["group"]; rows: { service: BookableService; addOns: AddOnSet[] }[] };

// the server's groups in the order it lists them; an Add-on sits after the last Service it goes with
export function serviceGroups(services: BookableService[]): ServiceGroup[] {
  const bases = services.filter((s) => !s.isAddOn || !s.goesWith.some((id) => isBase(services, id)));
  const sets = new Map<string, AddOnSet>();
  for (const addOn of services.filter((s) => !bases.includes(s))) {
    const goesWith = bases.filter((b) => addOn.goesWith.includes(b.id));
    const key = goesWith.map((b) => b.id).join();
    const set = sets.get(key) ?? { goesWith, addOns: [] };
    set.addOns.push(addOn);
    sets.set(key, set);
  }
  const groups: ServiceGroup[] = [];
  for (const service of bases) {
    let group = groups.find((g) => g.group === service.group);
    if (!group) groups.push((group = { group: service.group, rows: [] }));
    group.rows.push({ service, addOns: [...sets.values()].filter((set) => set.goesWith.at(-1) === service) });
  }
  return groups;
}

const isBase = (services: BookableService[], id: string) => services.some((s) => s.id === id && !s.isAddOn);

export function GroupedServicePicker({
  services,
  value,
  onChange,
  under,
}: {
  services: BookableService[];
  value: string[];
  onChange: (codes: string[]) => void;
  // anything to say right under a Service, by its id
  under?: (serviceId: string) => ReactNode;
}) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  const id = useId();
  const either = (list: BookableService[]) =>
    new Intl.ListFormat(intlLocale(locale), { type: "disjunction" }).format(list.map((s) => localName(s.name, locale)));
  return (
    <CheckboxGroup aria-label={t("services")} value={value} onChange={onChange} className="flex flex-col gap-5">
      {serviceGroups(services).map(({ group, rows }) => (
        <div key={group} role="group" aria-labelledby={`${id}-${group}`} className="flex flex-col gap-2">
          <h3 id={`${id}-${group}`} className="text-sm font-semibold text-muted">
            {t(`groups.${group}`)}
          </h3>
          {rows.map(({ service, addOns }) => (
            <Fragment key={service.id}>
              <ServiceChoice service={service} />
              {under?.(service.id)}
              {addOns.map((set) => (
                <div
                  key={set.addOns[0]!.id}
                  role="group"
                  aria-labelledby={`${id}-${set.addOns[0]!.id}`}
                  className="ms-3 flex flex-col gap-2 border-s-2 border-separator ps-3"
                >
                  <p id={`${id}-${set.addOns[0]!.id}`} className="text-xs text-muted">
                    {t("addOnsFor", { services: either(set.goesWith) })}
                  </p>
                  {set.addOns.map((s) => (
                    <Fragment key={s.id}>
                      <ServiceChoice service={s} />
                      {under?.(s.id)}
                    </Fragment>
                  ))}
                </div>
              ))}
            </Fragment>
          ))}
        </div>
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
              className="group h-auto w-full min-w-0 flex-col gap-0 px-0 py-2"
            >
              <span className="text-xs text-muted group-data-[selected=true]:text-current">{parts.weekday}</span>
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
          <dt className="text-muted">
            {t("tierDiscount", { pct: formatPercent(availability.tierDiscountPct, locale) })}
          </dt>
          <dd className="tabular-nums">{formatRm(availability.estimatedTotalSen - availability.totalSen, locale)}</dd>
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
