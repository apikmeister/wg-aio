"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { Button, Label, ListBox, Select, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { ProblemState } from "@/components/problem-state";
import { CarCard } from "@/components/public/car-card";
import { SavedLink } from "@/components/public/save-car";
import { EmptyState } from "@/components/states";
import { CAR_SORTS, CAR_STATUSES, filterCars, filtersQuery, NO_FILTERS, PRICE_BANDS } from "@/lib/public-site";
import type { CarFilters, Loaded, PublicListing, PublicListings } from "@/lib/public-site";

const ANY = "any";

// every car for sale, narrowed by what the buyer picks; the picks stay in the link
export function CarsPage({
  listings,
  start,
  now,
}: {
  listings: Loaded<PublicListings>;
  start: CarFilters;
  now: string | null;
}) {
  const t = useTranslations("public.showroom");
  const router = useRouter();
  const [filters, setFilters] = useState(start);

  const change = (patch: Partial<CarFilters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    // no trip to the server: the list is already here
    window.history.replaceState(null, "", `${window.location.pathname}${filtersQuery(next)}`);
  };

  if (listings.data === undefined) {
    return (
      <Shell lead={null}>
        <ProblemState error={listings.problem} onRetry={() => router.refresh()} />
      </Shell>
    );
  }

  const cars = listings.data.listings;
  const shown = filterCars(cars, filters);
  const narrowed = filtersQuery({ ...filters, status: NO_FILTERS.status, sort: NO_FILTERS.sort }) !== "";

  return (
    <Shell lead={t("allLead", { count: shown.length })}>
      <Filters cars={cars} filters={filters} onChange={change} />
      {shown.length === 0 ? (
        <div className="flex flex-col items-start gap-3">
          <EmptyState title={t("noMatchTitle")} body={t("noMatchBody")} />
          {narrowed && (
            <Button variant="outline" className="min-h-11" onPress={() => change(NO_FILTERS)}>
              {t("clearFilters")}
            </Button>
          )}
        </div>
      ) : (
        <ul aria-label={t("cars")} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((car) => (
            <li key={car.id}>
              <CarCard car={car} now={now} />
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}

function Shell({ lead, children }: { lead: string | null; children: ReactNode }) {
  const t = useTranslations("public.showroom");
  return (
    <div className="flex flex-col gap-6">
      <div className="flex max-w-2xl flex-col gap-2">
        <h1 className="wg-display text-3xl font-semibold text-balance md:text-4xl">{t("title")}</h1>
        {lead && <p className="text-sm text-muted">{lead}</p>}
        <p className="text-sm text-pretty text-muted">{t("buyers")}</p>
        <SavedLink />
      </div>
      {children}
    </div>
  );
}

function Filters({
  cars,
  filters,
  onChange,
}: {
  cars: PublicListing[];
  filters: CarFilters;
  onChange: (patch: Partial<CarFilters>) => void;
}) {
  const t = useTranslations("public.showroom");
  const tCar = useTranslations("car");
  const makes = [...new Set(cars.flatMap((c) => (c.make ? [c.make] : [])))].sort((a, b) => a.localeCompare(b));
  const bodies = [...new Set(cars.map((c) => c.body))];

  return (
    <div className="flex flex-col gap-4">
      <ToggleButtonGroup
        aria-label={t("status")}
        selectionMode="single"
        disallowEmptySelection
        size="sm"
        className="self-start [&_button]:min-w-11"
        selectedKeys={[filters.status]}
        onSelectionChange={(keys) => {
          const [picked] = keys;
          const status = CAR_STATUSES.find((s) => s === picked);
          if (status) onChange({ status });
        }}
      >
        {CAR_STATUSES.map((s) => (
          <ToggleButton key={s} id={s}>
            {t(`statuses.${s}`)}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Pick
          label={t("makeFilter")}
          value={filters.make ?? ANY}
          options={[[ANY, t("anyMake")], ...makes.map((m) => [m, m] as const)]}
          onChange={(make) => onChange({ make: make === ANY ? null : make })}
        />
        <Pick
          label={t("bodyFilter")}
          value={filters.body ?? ANY}
          options={[[ANY, t("anyBody")], ...bodies.map((b) => [b, tCar(`bodies.${b}`)] as const)]}
          onChange={(body) => onChange({ body: bodies.find((b) => b === body) ?? null })}
        />
        <Pick
          label={t("priceFilter")}
          value={filters.price ?? ANY}
          options={[[ANY, t("anyPrice")], ...PRICE_BANDS.map((p) => [p, t(`prices.${p}`)] as const)]}
          onChange={(price) => onChange({ price: PRICE_BANDS.find((p) => p === price) ?? null })}
        />
        <Pick
          label={t("sort")}
          value={filters.sort}
          options={CAR_SORTS.map((s) => [s, t(`sorts.${s}`)] as const)}
          onChange={(sort) => onChange({ sort: CAR_SORTS.find((s) => s === sort) ?? NO_FILTERS.sort })}
        />
      </div>
    </div>
  );
}

function Pick({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: (readonly [string, string])[];
  onChange: (value: string) => void;
}) {
  return (
    <Select
      className="min-w-0"
      value={value}
      onChange={(key) => {
        if (typeof key === "string") onChange(key);
      }}
    >
      <Label className="text-xs text-muted">{label}</Label>
      <Select.Trigger className="min-h-11 w-full">
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {options.map(([id, text]) => (
            <ListBox.Item key={id} id={id} textValue={text}>
              {text}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
