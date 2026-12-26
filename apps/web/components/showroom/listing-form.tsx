"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Button, Checkbox, Description, Input, Label, ListBox, Select, TextArea, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CAR_BODIES,
  CAR_CONDITIONS,
  CAR_FEATURES,
  DRIVES,
  FUELS,
  GEARBOXES,
  PRICE_CUT_DAYS,
  SERVICE_HISTORIES,
} from "@wg/contract/client";
import { useLocale, useTranslations } from "next-intl";
import { InlineRadios, SizeRadios } from "@/components/customer-fields";
import type { SizeClass } from "@/components/customer-fields";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { rmInput, toSen } from "@/lib/format";
import { LISTINGS_KEY, listingTitle } from "@/lib/showroom";
import type { AdminListing } from "@/lib/showroom";

type Specs = AdminListing["specs"];
type Body = AdminListing["body"];
type Gearbox = AdminListing["transmission"];
type Feature = Specs["features"][number];

// where recond cars usually come from
const IMPORT_COUNTRIES = ["JP", "GB", "AU", "TH", "DE", "US"] as const;

const NUMBERS = ["registeredYear", "engineCc", "powerHp", "gears", "seats", "doors", "owners"] as const;
type NumberKey = (typeof NUMBERS)[number];

type Values = {
  make: string;
  model: string;
  variant: string;
  year: string;
  colour: string;
  sizeClass: SizeClass | null;
  price: string;
  mileage: string;
  body: Body | null;
  transmission: Gearbox | null;
  en: string;
  ms: string;
  zh: string;
  condition: Specs["condition"];
  fuel: Specs["fuel"];
  drive: Specs["drive"];
  serviceHistory: Specs["serviceHistory"];
  warrantyUntil: string;
  importCountry: string | null;
  auctionGrade: string;
  features: Feature[];
  otherEn: string;
  otherMs: string;
  otherZh: string;
} & Record<NumberKey, string>;

const EMPTY: Values = {
  make: "",
  model: "",
  variant: "",
  year: "",
  colour: "",
  sizeClass: null,
  price: "",
  mileage: "",
  body: null,
  transmission: null,
  en: "",
  ms: "",
  zh: "",
  condition: "used",
  registeredYear: "",
  engineCc: "",
  powerHp: "",
  gears: "",
  seats: "",
  doors: "",
  owners: "",
  fuel: null,
  drive: null,
  serviceHistory: null,
  warrantyUntil: "",
  importCountry: null,
  auctionGrade: "",
  features: [],
  otherEn: "",
  otherMs: "",
  otherZh: "",
};

const shown = (n: number | null) => (n === null ? "" : String(n));

const fromListing = (l: AdminListing): Values => ({
  make: l.vehicle.make ?? "",
  model: l.vehicle.model ?? "",
  variant: l.specs.variant ?? "",
  year: shown(l.vehicle.year),
  colour: l.vehicle.colour ?? "",
  sizeClass: l.vehicle.sizeClass,
  price: rmInput(l.priceSen),
  mileage: String(l.mileageKm),
  body: l.body,
  transmission: l.transmission,
  en: l.description.en,
  ms: l.description.ms ?? "",
  zh: l.description["zh-CN"] ?? "",
  condition: l.specs.condition,
  registeredYear: shown(l.specs.registeredYear),
  engineCc: shown(l.specs.engineCc),
  powerHp: shown(l.specs.powerHp),
  gears: shown(l.specs.gears),
  seats: shown(l.specs.seats),
  doors: shown(l.specs.doors),
  owners: shown(l.specs.owners),
  fuel: l.specs.fuel,
  drive: l.specs.drive,
  serviceHistory: l.specs.serviceHistory,
  warrantyUntil: l.specs.warrantyUntil ?? "",
  importCountry: l.specs.importCountry,
  auctionGrade: l.specs.auctionGrade ?? "",
  features: l.specs.features,
  otherEn: l.specs.featuresOther?.en ?? "",
  otherMs: l.specs.featuresOther?.ms ?? "",
  otherZh: l.specs.featuresOther?.["zh-CN"] ?? "",
});

const WHOLE = /^\d{1,7}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const words = (en: string, ms: string, zh: string) => ({
  en: en.trim(),
  ...(ms.trim() ? { ms: ms.trim() } : {}),
  ...(zh.trim() ? { "zh-CN": zh.trim() } : {}),
});

// what goes to the server, or null while a field can't be read; the server checks it all again
function toBody(v: Values) {
  const priceSen = toSen(v.price);
  const filled = [v.make, v.model, v.colour, v.en].every((s) => s.trim() !== "");
  const numbersOk = NUMBERS.every((k) => v[k].trim() === "" || WHOLE.test(v[k].trim()));
  const warranty = v.warrantyUntil.trim();
  if (
    !filled ||
    !v.sizeClass ||
    !v.body ||
    !v.transmission ||
    priceSen === null ||
    !WHOLE.test(v.year.trim()) ||
    !WHOLE.test(v.mileage.trim()) ||
    !numbersOk ||
    (warranty !== "" && !DATE.test(warranty))
  ) {
    return null;
  }
  const recond = v.condition === "recond";
  const numbers = Object.fromEntries(NUMBERS.map((k) => [k, v[k].trim() === "" ? null : Number(v[k])])) as Record<
    NumberKey,
    number | null
  >;
  return {
    vehicle: {
      make: v.make.trim(),
      model: v.model.trim(),
      year: Number(v.year),
      colour: v.colour.trim(),
      sizeClass: v.sizeClass,
    },
    priceSen,
    mileageKm: Number(v.mileage),
    body: v.body,
    transmission: v.transmission,
    description: words(v.en, v.ms, v.zh),
    specs: {
      variant: v.variant.trim() || null,
      condition: v.condition,
      ...numbers,
      fuel: v.fuel,
      drive: v.drive,
      serviceHistory: v.serviceHistory,
      warrantyUntil: warranty || null,
      // only a recond car keeps where it came from
      importCountry: recond ? v.importCountry : null,
      auctionGrade: recond ? v.auctionGrade.trim() || null : null,
      features: CAR_FEATURES.filter((f) => v.features.includes(f)),
      featuresOther: v.otherEn.trim() ? words(v.otherEn, v.otherMs, v.otherZh) : null,
    },
  };
}

// "none" is already a service history
const NONE = "not_given";

// a pick that may be left as "Not given"
function MaybeSelect<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V | null;
  options: { value: V; label: string }[];
  onChange: (value: V | null) => void;
}) {
  const t = useTranslations("showroom.listings");
  const all = [{ value: NONE, label: t("notGiven") }, ...options];
  return (
    <Select
      className="min-w-0"
      value={value ?? NONE}
      onChange={(key) => {
        if (key !== null) onChange(key === NONE ? null : (String(key) as V));
      }}
    >
      <Label>{label}</Label>
      <Select.Trigger className="pointer-coarse:min-h-11">
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {all.map((o) => (
            <ListBox.Item key={o.value} id={o.value} textValue={o.label}>
              {o.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

// adds a car, or edits one when given its Listing
export function ListingForm({
  editing,
  photos,
  onDone,
  onCancel,
}: {
  editing?: AdminListing;
  photos?: ReactNode;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("showroom.listings");
  const tCar = useTranslations("car");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Values>(editing ? fromListing(editing) : EMPTY);
  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }));
  const body = toBody(values);
  const countries = new Intl.DisplayNames([locale], { type: "region" });

  const save = useMutation({
    mutationFn: async () => {
      if (!body) return;
      if (editing) {
        await dataOrThrow(
          api.PATCH("/api/admin/showroom/listings/{id}", { params: { path: { id: editing.id } }, body }),
        );
      } else {
        await dataOrThrow(api.POST("/api/admin/showroom/listings", { body }));
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: LISTINGS_KEY });
      onDone(editing ? t("saved") : t("added"));
    },
  });

  type TextKey = {
    [K in keyof Values]: Values[K] extends string ? K : never;
  }[keyof Values];
  const field = (key: TextKey, label: string, numeric = false) => (
    <TextField value={values[key]} onChange={(value) => set({ [key]: value })}>
      <Label>{label}</Label>
      <Input autoComplete="off" {...(numeric ? { inputMode: "numeric" as const } : {})} />
    </TextField>
  );
  const paragraph = (key: "en" | "ms" | "zh" | "otherEn" | "otherMs" | "otherZh", label: string, max: number) => (
    <TextField value={values[key]} onChange={(value) => set({ [key]: value })} maxLength={max}>
      <Label>{label}</Label>
      <TextArea rows={key.startsWith("other") ? 2 : 3} />
    </TextField>
  );
  const named = <V extends string>(list: readonly V[], name: (value: V) => string) =>
    list.map((value) => ({ value, label: name(value) }));
  const title = editing ? t("editTitle", { car: listingTitle(editing) }) : t("add");

  return (
    <form
      aria-label={title}
      className="flex min-w-0 flex-col gap-4 rounded-[var(--radius)] border border-border bg-surface p-4 sm:p-5"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (body) save.mutate();
      }}
    >
      <h2 className="wg-display text-lg font-semibold break-words">{title}</h2>
      {photos}
      <div className="grid gap-3 sm:grid-cols-2">
        {field("make", t("make"))}
        {field("model", t("model"))}
        {field("variant", t("variant"))}
        {field("year", t("year"), true)}
        {field("colour", t("colour"))}
      </div>
      <SizeRadios label={t("sizeClass")} value={values.sizeClass} onChange={(sizeClass) => set({ sizeClass })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField value={values.price} onChange={(price) => set({ price })}>
          <Label>{t("priceRm")}</Label>
          <Input inputMode="decimal" autoComplete="off" />
          {editing?.published && <Description>{t("priceCutHint", { days: PRICE_CUT_DAYS })}</Description>}
        </TextField>
        {field("mileage", t("mileage"), true)}
      </div>
      <InlineRadios
        label={t("body")}
        values={CAR_BODIES}
        name={(b) => tCar(`bodies.${b}`)}
        value={values.body}
        onChange={(b) => set({ body: b })}
      />
      <InlineRadios
        label={t("transmission")}
        values={GEARBOXES}
        name={(g) => tCar(`gearboxes.${g}`)}
        value={values.transmission}
        onChange={(g) => set({ transmission: g })}
      />
      {paragraph("en", t("descriptionEn"), 2000)}
      {paragraph("ms", t("descriptionMs"), 2000)}
      {paragraph("zh", t("descriptionZh"), 2000)}

      <fieldset className="flex min-w-0 flex-col gap-4 border-t border-separator pt-4">
        <legend className="contents">
          <span className="wg-display text-base font-semibold">{t("specsTitle")}</span>
        </legend>
        <p className="-mt-2 text-sm text-pretty text-muted">{t("specsLead")}</p>
        <InlineRadios
          label={tCar("condition")}
          values={CAR_CONDITIONS}
          name={(c) => tCar(`conditions.${c}`)}
          value={values.condition}
          onChange={(condition) => set({ condition })}
        />
        {values.condition === "recond" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <MaybeSelect
              label={tCar("importCountry")}
              value={values.importCountry}
              options={IMPORT_COUNTRIES.map((c) => ({ value: c, label: countries.of(c) ?? c }))}
              onChange={(importCountry) => set({ importCountry })}
            />
            {field("auctionGrade", tCar("auctionGrade"))}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {field("registeredYear", t("registeredYear"), true)}
          {field("owners", tCar("owners"), true)}
          {field("engineCc", t("engineCc"), true)}
          {field("powerHp", t("powerHp"), true)}
          <MaybeSelect
            label={tCar("fuel")}
            value={values.fuel}
            options={named(FUELS, (f) => tCar(`fuels.${f}`))}
            onChange={(fuel) => set({ fuel })}
          />
          {field("gears", t("gears"), true)}
          <MaybeSelect
            label={tCar("drive")}
            value={values.drive}
            options={named(DRIVES, (d) => tCar(`drives.${d}`))}
            onChange={(drive) => set({ drive })}
          />
          {field("seats", tCar("seats"), true)}
          {field("doors", tCar("doors"), true)}
          <MaybeSelect
            label={tCar("serviceHistory")}
            value={values.serviceHistory}
            options={named(SERVICE_HISTORIES, (h) => tCar(`serviceHistories.${h}`))}
            onChange={(serviceHistory) => set({ serviceHistory })}
          />
          <TextField value={values.warrantyUntil} onChange={(warrantyUntil) => set({ warrantyUntil })}>
            <Label>{t("warrantyUntil")}</Label>
            <Input type="date" />
          </TextField>
        </div>
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{tCar("features")}</legend>
          <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2 pointer-coarse:gap-y-0">
            {CAR_FEATURES.map((f) => (
              <Checkbox
                key={f}
                isSelected={values.features.includes(f)}
                onChange={(on) =>
                  set({ features: on ? [...values.features, f] : values.features.filter((x) => x !== f) })
                }
                className="pointer-coarse:min-h-11"
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <Label>{tCar(`featureNames.${f}`)}</Label>
                </Checkbox.Content>
              </Checkbox>
            ))}
          </div>
        </fieldset>
        {paragraph("otherEn", t("featuresOtherEn"), 300)}
        {paragraph("otherMs", t("featuresOtherMs"), 300)}
        {paragraph("otherZh", t("featuresOtherZh"), 300)}
      </fieldset>

      <ScreenProblem messages="showroom.listings" error={save.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" isDisabled={!body} isPending={save.isPending}>
          {editing ? t("save") : t("addSubmit")}
        </Button>
        <Button variant="ghost" onPress={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
