"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import { LOCALES } from "@/lib/prefs";
import { AreaSave, AreaScreen, CellField, NO_WORDS, textOf, HeldWhile } from "./area";
import type { Words } from "./area";
import { changesOf } from "./unsaved";

type Contact = Json<"/api/admin/settings/showroom-contact", "get">;
type Draft = { phone: string; address: Words; mapUrl: string; rate: string; downPct: string; years: string };

const KEY = ["admin", "settings", "showroom-contact"] as const;
const FIELDS = [
  "phone",
  "mapUrl",
  ...LOCALES.map((l) => `address.${l}`),
  "finance.rateBp",
  "finance.downPct",
  "finance.years",
];
const RATE = /^\d{1,2}(\.\d{1,2})?$/;
const WHOLE = /^\d{1,2}$/;

// the rate is typed as a percent, like 3.00, and kept in basis points
const financeOf = (d: Draft) => {
  const [rate, down, years] = [d.rate.trim(), d.downPct.trim(), d.years.trim()];
  const wrong = [
    ...(RATE.test(rate) ? [] : ["finance.rateBp"]),
    ...(WHOLE.test(down) && Number(down) <= 90 ? [] : ["finance.downPct"]),
    ...(WHOLE.test(years) && Number(years) >= 1 && Number(years) <= 9 ? [] : ["finance.years"]),
  ];
  if (wrong.length) return { wrong };
  return { finance: { rateBp: Math.round(Number(rate) * 100), downPct: Number(down), years: Number(years) } };
};

const draftOf = (c: Contact): Draft => ({
  phone: c.phone ?? "",
  address: c.address ? { en: c.address.en, ms: c.address.ms ?? "", "zh-CN": c.address["zh-CN"] ?? "" } : NO_WORDS,
  mapUrl: c.mapUrl ?? "",
  rate: (c.finance.rateBp / 100).toFixed(2),
  downPct: String(c.finance.downPct),
  years: String(c.finance.years),
});

export function ShowroomContactSettings() {
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/settings/showroom-contact")),
  });
  return (
    <AreaScreen area="showroomContact">
      {query.data ? <ShowroomContactForm contact={query.data} /> : <QueryState query={query} rows={3} />}
    </AreaScreen>
  );
}

function ShowroomContactForm({ contact }: { contact: Contact }) {
  const t = useTranslations("settings");
  const tLanguage = useTranslations("language");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(() => draftOf(contact));
  const [unread, setUnread] = useState<string[]>([]);
  const save = useMutation({
    mutationFn: ({ sent, finance }: { sent: Draft; finance: Contact["finance"] }) =>
      dataOrThrow(
        api.PUT("/api/admin/settings/showroom-contact", {
          body: { phone: sent.phone, address: textOf(sent.address), mapUrl: sent.mapUrl.trim() || null, finance },
        }),
      ),
    onSuccess: (saved) => {
      setDraft(draftOf(saved));
      queryClient.setQueryData(KEY, saved);
    },
  });
  const invalid = [...unread, ...problemFields(save.error, FIELDS)];
  const change = (next: Partial<Draft>) => setDraft((d) => ({ ...d, ...next }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const read = financeOf(draft);
    setUnread("wrong" in read ? read.wrong : []);
    if ("finance" in read) save.mutate({ sent: draft, finance: read.finance });
  };
  const was = draftOf(contact);
  const changes = changesOf(
    [
      { key: "phone", label: t("showroomContact.phone"), was: was.phone, now: draft.phone },
      ...LOCALES.map((l) => ({
        key: `address.${l}`,
        label: t("showroomContact.addressIn", { language: tLanguage(l) }),
        was: was.address[l],
        now: draft.address[l],
      })),
      { key: "mapUrl", label: t("showroomContact.mapUrl"), was: was.mapUrl, now: draft.mapUrl },
      { key: "finance.rateBp", label: t("showroomContact.rate"), was: was.rate, now: draft.rate },
      { key: "finance.downPct", label: t("showroomContact.downPct"), was: was.downPct, now: draft.downPct },
      { key: "finance.years", label: t("showroomContact.years"), was: was.years, now: draft.years },
    ],
    (v) => v.trim(),
  );
  const changed = (key: string) => changes.some((c) => c.key === key);

  return (
    <form aria-label={t("areas.showroomContact.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <HeldWhile saving={save.isPending}>
        <CellField
          label={t("showroomContact.phone")}
          value={draft.phone}
          onChange={(phone) => change({ phone })}
          invalid={invalid.includes("phone")}
          changed={changed("phone")}
          showLabel
          className="max-w-xs"
        />
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-2 text-sm font-semibold">{t("showroomContact.address")}</legend>
          {LOCALES.map((l) => {
            const label = t("showroomContact.addressIn", { language: tLanguage(l) });
            return (
              <CellField
                key={l}
                label={l === "en" ? label : t("optional", { label })}
                value={draft.address[l]}
                onChange={(text) => change({ address: { ...draft.address, [l]: text } })}
                invalid={invalid.includes(`address.${l}`)}
                changed={changed(`address.${l}`)}
                showLabel
                className="min-w-0"
              />
            );
          })}
        </fieldset>
        <CellField
          label={t("optional", { label: t("showroomContact.mapUrl") })}
          value={draft.mapUrl}
          onChange={(mapUrl) => change({ mapUrl })}
          invalid={invalid.includes("mapUrl")}
          changed={changed("mapUrl")}
          showLabel
          className="min-w-0"
        />
        <p className="text-sm text-muted">{t("showroomContact.mapUrlHint")}</p>
        <fieldset className="flex min-w-0 flex-col gap-3 border-t border-separator pt-4">
          <legend className="contents">
            <span className="text-sm font-semibold">{t("showroomContact.financeTitle")}</span>
          </legend>
          <p className="text-sm text-pretty text-muted">{t("showroomContact.financeLead")}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <CellField
              label={t("showroomContact.rate")}
              value={draft.rate}
              onChange={(rate) => change({ rate })}
              type="number"
              step={0.01}
              invalid={invalid.includes("finance.rateBp")}
              changed={changed("finance.rateBp")}
              showLabel
              className="min-w-0"
            />
            <CellField
              label={t("showroomContact.downPct")}
              value={draft.downPct}
              onChange={(downPct) => change({ downPct })}
              type="number"
              step={1}
              invalid={invalid.includes("finance.downPct")}
              changed={changed("finance.downPct")}
              showLabel
              className="min-w-0"
            />
            <CellField
              label={t("showroomContact.years")}
              value={draft.years}
              onChange={(years) => change({ years })}
              type="number"
              step={1}
              invalid={invalid.includes("finance.years")}
              changed={changed("finance.years")}
              showLabel
              className="min-w-0"
            />
          </div>
        </fieldset>
      </HeldWhile>
      <AreaSave area="showroomContact" saving={save} changes={changes} />
    </form>
  );
}
