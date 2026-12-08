"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Input, Label, TextArea, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { SizeRadios } from "@/components/customer-fields";
import type { SizeClass } from "@/components/customer-fields";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { rmInput, toSen } from "@/lib/format";
import { LISTINGS_KEY, listingTitle } from "@/lib/showroom";
import type { AdminListing } from "@/lib/showroom";

type Values = {
  make: string;
  model: string;
  year: string;
  colour: string;
  sizeClass: SizeClass | null;
  price: string;
  mileage: string;
  body: string;
  transmission: string;
  en: string;
  ms: string;
  zh: string;
};

const EMPTY: Values = {
  make: "",
  model: "",
  year: "",
  colour: "",
  sizeClass: null,
  price: "",
  mileage: "",
  body: "",
  transmission: "",
  en: "",
  ms: "",
  zh: "",
};

const fromListing = (l: AdminListing): Values => ({
  make: l.vehicle.make ?? "",
  model: l.vehicle.model ?? "",
  year: l.vehicle.year === null ? "" : String(l.vehicle.year),
  colour: l.vehicle.colour ?? "",
  sizeClass: l.vehicle.sizeClass,
  price: rmInput(l.priceSen),
  mileage: String(l.mileageKm),
  body: l.body,
  transmission: l.transmission,
  en: l.description.en,
  ms: l.description.ms ?? "",
  zh: l.description["zh-CN"] ?? "",
});

const WHOLE = /^\d{1,7}$/;

// what goes to the server, or null while a field can't be read; the server checks it all again
function toBody(v: Values) {
  const priceSen = toSen(v.price);
  const filled = [v.make, v.model, v.colour, v.body, v.transmission, v.en].every((s) => s.trim() !== "");
  if (!filled || !v.sizeClass || priceSen === null || !WHOLE.test(v.year.trim()) || !WHOLE.test(v.mileage.trim())) {
    return null;
  }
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
    body: v.body.trim(),
    transmission: v.transmission.trim(),
    description: {
      en: v.en.trim(),
      ...(v.ms.trim() ? { ms: v.ms.trim() } : {}),
      ...(v.zh.trim() ? { "zh-CN": v.zh.trim() } : {}),
    },
  };
}

// adds a car, or edits one when given its Listing
export function ListingForm({
  editing,
  onDone,
  onCancel,
}: {
  editing?: AdminListing;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("showroom.listings");
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Values>(editing ? fromListing(editing) : EMPTY);
  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }));
  const body = toBody(values);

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

  const field = (key: keyof Omit<Values, "sizeClass">, label: string, numeric = false) => (
    <TextField value={values[key]} onChange={(value) => set({ [key]: value })}>
      <Label>{label}</Label>
      <Input variant="secondary" autoComplete="off" {...(numeric ? { inputMode: "numeric" as const } : {})} />
    </TextField>
  );
  const description = (key: "en" | "ms" | "zh", label: string) => (
    <TextField value={values[key]} onChange={(value) => set({ [key]: value })} maxLength={2000}>
      <Label>{label}</Label>
      <TextArea rows={3} />
    </TextField>
  );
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
      <div className="grid gap-3 sm:grid-cols-2">
        {field("make", t("make"))}
        {field("model", t("model"))}
        {field("year", t("year"), true)}
        {field("colour", t("colour"))}
      </div>
      <SizeRadios label={t("sizeClass")} value={values.sizeClass} onChange={(sizeClass) => set({ sizeClass })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField value={values.price} onChange={(price) => set({ price })}>
          <Label>{t("priceRm")}</Label>
          <Input variant="secondary" inputMode="decimal" autoComplete="off" />
        </TextField>
        {field("mileage", t("mileage"), true)}
        {field("body", t("body"))}
        {field("transmission", t("transmission"))}
      </div>
      {description("en", t("descriptionEn"))}
      {description("ms", t("descriptionMs"))}
      {description("zh", t("descriptionZh"))}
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
