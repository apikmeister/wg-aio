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
type Draft = { phone: string; address: Words; mapUrl: string };

const KEY = ["admin", "settings", "showroom-contact"] as const;
const FIELDS = ["phone", "mapUrl", ...LOCALES.map((l) => `address.${l}`)];

const draftOf = (c: Contact): Draft => ({
  phone: c.phone ?? "",
  address: c.address ? { en: c.address.en, ms: c.address.ms ?? "", "zh-CN": c.address["zh-CN"] ?? "" } : NO_WORDS,
  mapUrl: c.mapUrl ?? "",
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
  const save = useMutation({
    mutationFn: (sent: Draft) =>
      dataOrThrow(
        api.PUT("/api/admin/settings/showroom-contact", {
          body: { phone: sent.phone, address: textOf(sent.address), mapUrl: sent.mapUrl.trim() || null },
        }),
      ),
    onSuccess: (saved) => {
      setDraft(draftOf(saved));
      queryClient.setQueryData(KEY, saved);
    },
  });
  const invalid = problemFields(save.error, FIELDS);
  const change = (next: Partial<Draft>) => setDraft((d) => ({ ...d, ...next }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(draft);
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
      </HeldWhile>
      <AreaSave area="showroomContact" saving={save} changes={changes} />
    </form>
  );
}
